# Recovery compatibility

The prototype recovery commands depend on tables, roles, worker leases and
release records absent from the [Journal schema](storage/migrations/001_journal.sql).
They cannot certify a backup or a restored service. The CLI and the copy,
load and probe scripts exit unsuccessfully. Status reports unknown. The
old PostgreSQL rehearsal modes also refuse to run. Do not install scheduled
jobs or interpret historical results as coverage for this release.

An ordinary process restart resumes from the same PostgreSQL database.
[Import](IMPORT.md) transfers a stopped local journal to an empty account.
Neither procedure recovers a lost database. This release supplies no new
backup or disaster recovery procedure. Keep the original project and any
existing archives intact and separate from a [fresh deployment](RAILWAY.md).
