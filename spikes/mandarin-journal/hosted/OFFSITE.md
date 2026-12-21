# Recover the Journal without Railway

Use this when Railway or the account is lost. For an ordinary rewind use
[Railway PITR](RESTORE.md). The daily snapshot can lose about a day of
commits, longer after a missed run. It contains the whole journal database,
including screenshots. **Keep the service synthetic until both recovery
paths have passed with the actual accounts and an independent operator kit.**

Work from `spikes/mandarin-journal` in a private terminal with tracing off
and `umask 077`. Use encrypted, owner-only storage outside Git for secrets,
operator files and temporary restores. Keep raw output private.

## Set up once

1. **Keep the decryption key yourself. Losing every copy of this key makes
   every backup encrypted to it useless.** On the owner's trusted machine
   use [age-keygen](https://github.com/FiloSottile/age/blob/main/doc/age-keygen.1.ronn)
   to create an X25519 identity. With age 1.2 use the following commands.
   On versions defaulting to hybrid keys add `-pq=false` when generating.

   ```sh
   age-keygen -o /private/journal.agekey
   age-keygen -y /private/journal.agekey
   ```

   Only the public `age1…` recipient goes to the job. Keep two protected
   copies of the private identity in separate places outside both providers.
   Test both by restoring. Keep old identities until their last copies expire.
2. Create a dedicated private **unversioned** general purpose S3 bucket
   outside Railway with separate account recovery and MFA. Block public
   access, disable ACLs, enforce HTTPS and restrict policy administration
   to the owner. Enable independent object-level audit records for provenance.
   Choose a region suitable for private data. Configure one
   enabled [lifecycle expiration](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html)
   rule on `daily/` for 30 days, including zero-byte objects. This expires
   ciphertext, markers and abandoned uploads. Removal is asynchronous.
   Versioning would also need noncurrent version expiry and marker cleanup.
3. Create three separate principals with no other access. Substitute the
   bucket name. For AWS give the job only this identity policy and enforce
   [conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes-enforce.html)
   in the bucket policy as well.

   ```json
   {"Version":"2012-10-17","Statement":[{
     "Effect":"Allow","Action":"s3:PutObject","Resource":"arn:aws:s3:::BUCKET/daily/*",
     "Condition":{"Null":{"s3:if-none-match":"false"}}
   }]}
   ```

   Add this statement to the bucket policy. S3 accepts only `*` for this
   header. Require equivalent server-side enforcement on another provider.

   ```json
   {"Effect":"Deny","Principal":"*","Action":"s3:PutObject",
    "Resource":"arn:aws:s3:::BUCKET/daily/*","Condition":{"Null":{"s3:if-none-match":"true"}}}
   ```

   The status principal needs only `s3:ListBucket` on the bucket with
   `StringEquals` on `s3:prefix` set to `daily/`. The offline restore
   principal additionally needs `s3:GetObject` on `daily/*`. Neither goes
   to Railway. Save independent recovery access. Verify with disposable
   objects that the job can make a conditional PUT with SHA-256, a repeat
   fails, unconditional PUT is denied, and list, read, delete and policy
   changes are denied. A random filename alone cannot protect old copies.
4. Follow the [Railway checklist](RAILWAY.md#owner-checklist-for-a-new-project).
   [Bootstrap](storage/bootstrap.sql) creates `journal_dump`. On an existing
   009 installation the offline postgres administrator must first run
   `create role journal_dump login noinherit bypassrls;` once before
   migrating. Set a distinct SCRAM password with `\password journal_dump`.
   Require SCRAM on all login routes. Never grant membership in either
   direction. [Migration 010](storage/migrations/010_dump.sql) gives schema
   usage and SELECT on the two schemas' tables and sequences. Extend these
   grants deliberately for new objects. BYPASSRLS lets this one login read
   every learner despite forced policies. Protect it like the whole journal.
   It cannot change data or assume the owner. [pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html)
   runs with row security off so a filtered read fails.
5. Keep the [release archive](RECOVERY.md#record-a-deployment), a Git mirror
   including every recorded commit, operator tooling, independent access
   records, Clerk administration and DNS recovery available without Railway.
   Keep all release directories for retained copies. Stop scheduled copies
   and drain in-flight runs before maintenance. After each successful
   activation, verify the external timeline, update COPY_DEPLOYMENT on
   the job, then resume it. The job refuses a newer migration or a different
   database receipt before and after the dump.
6. Create an empty private Railway service named `copy`. Set the following
   service-local values before applying the full [definition](../.railway/railway.ts).
   Seal credentials. Do not use shared variables, a connection URL, an
   administrator login or a private age key.

   | Variable | Value |
   | --- | --- |
   | JOURNAL_DB_PASSWORD | Only the dump password |
   | AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY | Conditional writer |
   | COPY_ENDPOINT | HTTPS service origin such as https://s3.ap-southeast-1.amazonaws.com |
   | COPY_REGION, COPY_BUCKET | Signing region and bare bucket name |
   | COPY_DEPLOYMENT | Active deployment UUID from the published release timeline |
   | COPY_RECIPIENT | Verified public recipient |

   IaC supplies the private database hostname. Review the main branch
   [Dockerfile](recovery/Dockerfile) and commit before every build. Disable
   automatic deploys. Verify the deployed image, secret separation, no
   public network or volume, one Singapore replica and restart policy NEVER.
   [Railway cron](https://docs.railway.com/cron-jobs) starts it at 18:17 UTC
   daily (02:17 Singapore). Railway skips overlapping runs. The image limits
   runtime to two hours. Allow ephemeral space for the encrypted dump and
   stay below the provider's single PUT limit (5 GB on S3).
7. Trigger a run, then observe a scheduled run and exit. The one-shot command
   in a configured checkout with PostgreSQL 17 clients, age, OpenSSL and a
   recent AWS CLI is `bash hosted/recovery/copy.sh`. The service streams a
   consistent custom dump through age, stages only ciphertext and uploads
   once both processes succeed. Only an acknowledged upload gets an empty
   `.ok` marker. A lost response may leave an orphan. Check the
   [operator status](RECOVERY.md#routine-checks) with the list-only key.
   If overdue, check cron history, active runs, database access, recipient,
   disk, limits and S3 permissions. Correct the cause and rerun. Never
   manufacture a marker. Listing confirms presence and size. Only a restore
   demonstrates readability.

## Restore into a fresh cluster

1. Follow [full restore step 1](RESTORE.md#railway-rehearsal-and-incident-procedure).
   Stop ingress, jobs and provider calls. Preserve evidence. Loss of Railway
   access alone does not fence an old writer. If you cannot establish that
   it has stopped, keep the replacement isolated and closed.
2. Use the offline read credential and configured endpoint, region and bucket.
   List privately. Select the newest trustworthy pair with matching stems
   `daily/<UTC epoch seconds>-<deployment UUID>-<random hex>.age` and `.ok`.
   Check size, provider time, trusted audit records and expected loss against
   the pre-dump time. Set KEY to the full .age key. Never execute a dump of
   uncertain origin. Anyone with the public recipient can encrypt arbitrary
   SQL. Age detects damage but does not identify the sender. Verify the
   writing principal and origin using independent provider audit records.
   Stop if compromise is suspected. Stage the download and tools, then load on
   a disposable, isolated host without network or provider access.

   ```sh
   aws --endpoint-url "$COPY_ENDPOINT" --region "$COPY_REGION" s3api list-objects-v2 \
     --bucket "$COPY_BUCKET" --prefix daily/
   aws --endpoint-url "$COPY_ENDPOINT" --region "$COPY_REGION" s3api get-object \
     --bucket "$COPY_BUCKET" --key "$KEY" /private/journal.age
   ```

3. Match that UUID to an active entry in the independent `timeline.json`.
   Verify the digest of `<UUID>/release.json`. Retrieve its Git revision,
   domain, exact app image reference and PostgreSQL image digest and version.
   The archive has Skopeo `dir:` copies under `app/` and `postgres/` for
   transfer with `skopeo copy --preserve-digests`, plus the verified v1
   manifest, registry, lex and catalog under `language-assets/`. Use the
   recorded checkout, Node 24.24.0 and `npm ci`. Restore its archived
   `language-assets/.cache/v1/releases/v1/` files to that same path.
   Set the archived domain and image in [.railway/target.ts](../.railway/target.ts).
   Stage both apps privately by digest. Verify all three actual platform
   digests. Use the archived PostgreSQL 17 build with a new data directory
   and **no Railway variables, network exposure or archive credentials**.
4. As postgres create only an empty UTF8 database named `journal`. Use a
   local Unix socket on port 5432, SCRAM and a fresh administrator password.
   Disable SQL, error context and parameter logging for the load. Use a clean
   environment without inherited PG or cloud settings. In a private shell
   export JOURNAL_SOCKET, JOURNAL_DB_PASSWORD for postgres and TMPDIR on
   private encrypted storage with room for the expanded SQL. Run

   ```sh
   bash hosted/recovery/load.sh /private/journal.age /private/journal.agekey
   ```

   [Load](recovery/load.sh) decrypts and converts before executing SQL.
   One transaction recreates roles, membership and database restrictions,
   restores objects, owners, grants and all data, then clears inherited
   opening and replay evidence. Even a matching timeline starts closed.
   Passwords are absent. Set fresh role passwords privately before use.
   Never run migrations, activate or load again over existing data. On
   failure preserve evidence, check temporary files and retry from scratch.
5. Set JOURNAL_RELEASE_ARCHIVE to the protected archive. Use a private
   plan like this with the selected UUID, the complete app reference twice
   and PostgreSQL digest. No WAL bounds apply to a snapshot.

   ```json
   {"copy":"DEPLOYMENT-UUID","web":"REGISTRY/APP@sha256:…",
    "worker":"REGISTRY/APP@sha256:…","postgres":"sha256:…"}
   ```

   ```sh
   node hosted/recovery/cli.ts check /private/plan.json
   ```

   Require the matching deployment, expected pending counts and
   `opened: false`. Compare independent receipts, counts and image hashes
   for both test learners. Verify denied access and no claims. Use the
   [same full restore steps 5–9](RESTORE.md#railway-rehearsal-and-incident-procedure)
   with this plan and local socket instead of the tunnel. Use an independent
   new pgBackRest repository on the replacement host, enable archiving,
   restart, take a full, force and confirm fresh WAL and repeat check.
   Reconcile identities, revocations and erasures. Keep the old writer
   fenced. Use the same three opening confirmations, then individually
   review bindings and held jobs. Verify fresh sessions, two-way isolation,
   a subsequent restore and replacement daily copies before reliance.

## Rehearse

On the [Linux drill host](RESTORE.md#disposable-linux-rehearsal) add age,
OpenSSL and a Python virtual environment with the [CI dependencies](../../../.github/workflows/journal-postgres.yml).
Run `bash hosted/test/postgres.sh offsite`. It uses disposable PostgreSQL
17 clusters, loopback Moto S3, throwaway keys, synthetic images and stub
jobs. Only real accounts can verify actual cron timing and exit, private
networking, provider checksums and permission denials, expiry, billing,
capacity, independent custody, image recovery, Clerk access and cutover.
Repeat the complete drill with synthetic accounts before moving real data.
