-- A fresh cluster can reuse the source timeline number. Never commit the
-- inherited open state or accept evidence from a previous recovery.
do $$
begin
  update control.restore set opened_timeline='offsite', checked_timeline=null,
    sessions_after=null, target=null, replay_time=null, replay_lsn=null;
  if not found or journal.is_open() then raise exception 'Failed to close Journal'; end if;
end $$;
