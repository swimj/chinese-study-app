import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { maxAttempts } from '../storage/jobs.ts';
import { transaction } from '../storage/transaction.ts';
import { type Metadata, RecoveryError, restoredRelease } from './archive.ts';
import { integrity } from './integrity.ts';

const instant = z.iso.datetime({ precision: 3 });
const images = { web: z.string(), worker: z.string(), postgres: z.string() };
export const point = z.union([
  z.strictObject({ ...images, target: instant, from: instant, through: instant }),
  z.strictObject({ ...images, copy: z.uuid() }),
]);
type Point = z.infer<typeof point>;
const current = 'left(pg_walfile_name(pg_current_wal_insert_lsn()),8)';

// Check on the first promoted boot. PostgreSQL resets its replay readings
// on restart, including the restart to detach the source bucket. Keep the
// readings tied to this fork and recheck the history file on every use.
async function replay(db: PoolClient, target: string, opening: boolean) {
  const { rows: [state] } = await db.query(`
    select *, ${current} as timeline, target = $1::timestamptz as same_target
    from control.restore for update`, [target]);
  if (!state || state.timeline === state.opened_timeline) throw new RecoveryError('Expected a closed, promoted sibling');
  const checked = state.timeline === state.checked_timeline;
  if (opening && !checked) throw new RecoveryError('Run check on this sibling before opening');
  if (checked && !state.same_target) throw new RecoveryError('Restore target differs from checked point');
  const { rows: [file] } = await db.query(
    "select pg_read_file('pg_wal/' || $1 || '.history') as history", [state.timeline]);
  const end = file.history.trim().split('\n').at(-1).match(/^(\d+)\s+([\dA-F]+\/[\dA-F]+)\s+before (\d{4}-\d\d-\d\d .+)$/);
  if (!end || Number(end[1]) !== parseInt(state.opened_timeline,16)) {
    throw new RecoveryError('Expected time-target recovery from the open source timeline');
  }
  const { rows: [proof] } = await db.query(`
    with evidence as (
      select case when $1 then replay_lsn else pg_last_wal_replay_lsn() end as lsn,
             case when $1 then replay_time else pg_last_xact_replay_timestamp() end as last
      from control.restore
    )
    select lsn, last, lsn = $2::pg_lsn and last <= $3::timestamptz and $3::timestamptz < $4::timestamptz
      and ($1 or (current_setting('recovery_target_time')::timestamptz = $3::timestamptz
        and current_setting('recovery_target_inclusive')::boolean)) as reached from evidence`,
    [checked, end[2], target, end[3]]);
  if (!proof.reached) throw new RecoveryError('Replay position or time does not bracket target. Check before restarting.');
  if (!checked) await db.query(`update control.restore set checked_timeline=$1, target=$2,
    replay_lsn=pg_last_wal_replay_lsn(), replay_time=pg_last_xact_replay_timestamp()`, [state.timeline, target]);
  return { timeline: state.timeline, replayLsn: proof.lsn, lastReplayed: proof.last };
}

// Only load.sh installs the non-WAL sentinel. Neither a promoted sibling
// nor an ordinary writer may opt out of replay checks by changing the plan.
async function logical(db: PoolClient, opening: boolean) {
  const { rows: [state] } = await db.query(`
    select ${current} as timeline, checked_timeline from control.restore
    where opened_timeline='offsite' and target is null and replay_lsn is null and replay_time is null
    for update`);
  if (!state) throw new RecoveryError('Expected a closed offsite load');
  if (opening && state.timeline !== state.checked_timeline) throw new RecoveryError('Run check before opening');
  if (!opening) await db.query('update control.restore set checked_timeline=$1', [state.timeline]);
  return { timeline: state.timeline };
}

export const confirmations = ['--old-writer-fenced','--new-backup-verified','--new-wal-verified'] as const;

export async function restore(pool: Pool, root: string, plan: Point, build: Metadata, open?: string[]) {
  if (open && JSON.stringify(open) !== JSON.stringify(confirmations)) {
    throw new RecoveryError('Opening requires ' + confirmations.join(' '));
  }
  if (plan.web !== plan.worker || plan.web !== build.appImage) throw new RecoveryError('Application build mismatch');
  if (plan.postgres !== build.postgresImage) throw new RecoveryError('PostgreSQL image mismatch');
  return transaction(pool, async db => {
    await db.query("set transaction isolation level repeatable read");
    await db.query("set local search_path = pg_catalog; set local statement_timeout = '5min'");
    if ((await db.query('select pg_is_in_recovery() as recovering')).rows[0].recovering) {
      throw new RecoveryError('Recovery still in progress');
    }
    const deployment = await restoredRelease(root, db, plan, build);
    const pending = await integrity(db);
    const proof = 'copy' in plan ? await logical(db, !!open) : await replay(db, plan.target, !!open);
    if (open) {
      const { rows: [archive] } = await db.query(`
        select current_setting('archive_mode') = 'on' and last_archived_wal ~ ('^' || $1 || '[0-9A-F]{16}$')
          and (last_failed_time is null or last_failed_time < last_archived_time) as ok from pg_stat_archiver`,
        [proof.timeline]);
      if (!archive.ok) throw new RecoveryError('No healthy WAL handoff from restored timeline');
      await db.query(`
        update control.learners set reviewed=false, generation=generation+1, reading_token=null, reading_until=null;
        delete from journal.reading_previews;
        -- Keep held replies pending in the conversation until review.
        update journal.jobs j set status='queued', held=true, lease_token=null, lease_until=null,
          generation=l.generation from control.learners l
          where j.learner_id=l.learner_id and j.status in ('queued','running');
        delete from control.worker_health;
        update control.restore set opened_timeline=checked_timeline, sessions_after=clock_timestamp()`);
    }
    return { deployment, ...proof, pending, opened: !!open };
  });
}

const learner = z.uuid();
export const review = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('confirm'), learner, issuer: z.url(), subject: z.string().regex(/^user_[a-zA-Z0-9]+$/) }),
  z.strictObject({ action: z.enum(['release','cancel']), learner, job: z.uuid() }),
]);

export async function decide(pool: Pool, input: z.infer<typeof review>) {
  return transaction(pool, async db => {
    await db.query('set local search_path = pg_catalog');
    const { rows: [account] } = await db.query(`
      select enabled and reviewed as active from control.learners
      where learner_id=$1 and exists (select from control.restore
        where opened_timeline=${current} and sessions_after is not null) for update`, [input.learner]);
    if (!account) throw new RecoveryError('Expected a learner on an opened restore');
    let changed;
    if (input.action === 'confirm') {
      changed = await db.query(`update control.learners set reviewed=true
        where learner_id=$1 and issuer=$2 and subject=$3 and not reviewed and enabled`,
        [input.learner,input.issuer,input.subject]);
    } else if (input.action === 'release') {
      if (!account.active) throw new RecoveryError('Confirm current access before release');
      changed = await db.query(`update journal.jobs j set held=false, generation=l.generation,
          retry_base=greatest(retry_base,attempts+1-$3)
        from control.learners l where j.learner_id=l.learner_id and j.learner_id=$1 and j.job_id=$2
          and j.status='queued' and j.held`, [input.learner,input.job,maxAttempts]);
    } else {
      changed = await db.query(`with stopped as (
        update journal.jobs set status='cancelled',held=false
        where learner_id=$1 and job_id=$2 and status='queued' and held
        returning learner_id,job_id,attempts)
        insert into journal.trace(learner_id,job_id,attempt,event)
        select learner_id,job_id,attempts,'cancelled' from stopped`, [input.learner,input.job]);
    }
    if (!changed.rowCount) throw new RecoveryError('Expected an enabled unreviewed binding or a matching held job');
    return { reviewed: input.action };
  });
}
