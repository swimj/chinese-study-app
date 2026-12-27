-- Authenticated content reads are independent of the command worker.
-- The existing forced learner policies also apply to these column grants.
grant select (learner_id,id,bytes,kind) on journal.images to journal_web;
grant select (learner_id,id,body) on journal.documents to journal_web;
grant select (learner_id,id,title) on journal.threads to journal_web;
grant select (learner_id,id,thread_id,sequence,role,content,body) on journal.turns to journal_web;
grant select (learner_id,revision,practice_revision) on journal.journal_head to journal_web;

alter table journal.settings add column wake_at timestamptz;
grant update(wake_at) on journal.settings to journal_worker;
alter table journal.settings add column continuation jsonb;
grant update(continuation) on journal.settings to journal_worker;
