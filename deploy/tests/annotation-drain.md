# Annotation cutover verification

Normal releases build and preflight while the server remains open. During a planned cutover
the POSIX write lock lives in a host-owned directory on a local filesystem, not in MySQL.
A read-only application probe shares the same synchronized admission decision as job start/retry.
Queued/running accepted jobs finish with the previous web and NLP workers. The release
defers on timeout, unavailable state or unverifiable identity. New admissions use the unique
503 code `releaseDraining`; an earlier successful request ID still returns its original receipt.
The lease lasts through the candidate web and optional NLP probes. No attempt is retried by the release.

Only the audited #119 image can use the temporary single-table bootstrap fence. Its MySQL user
must be allowed to lock its own application table, read its own sessions, and kill its own
connections; no privileges are granted or changed. Both the exact web container identity and
its single Compose network and database peer addresses must match. A busy server is left running.
An unguarded submission that arrives *during this first maintenance cutover* can encounter an
unacknowledged error; the legacy binary does not know the new 503 protocol. The read lock is
held only around stopped-old-container verification; never start a JVM or run DDL under it.
Do not run parallel direct Compose cutovers or replace/unlink the lease inode. This does not
turn server failures or arbitrary manual SIGKILL into recoverable annotation work.

Verification:
- `cd backend && mvn test` (Java 21); ReleaseAdmissionTest runs the actual Python host
  lease where available, and otherwise a child JVM. No model keys or private text are required.
- `bash deploy/test-annotation-drain.sh`.
- For MySQL cutover races, provision a **new isolated local** MySQL 8.4 database named
  `smark_drain_test_<suffix>`, disposable test user with all privileges for that test schema,
  and skip-name-resolve, so distinct test clients on 127.0.0.2/.3/.4 are distinguishable.
  From the checkout run:
  `SMARK_DRAIN_TEST_DATABASE=smark_drain_test_example MYSQL_PORT=33306 MYSQL_USER=testuser python3 deploy/tests/legacy-drain-mysql.py`.
  Use a local client credential mechanism if necessary; no production settings are used.
  The test exits unless the scratch schema is empty and never drops it. It uses real MySQL
  transaction/metadata locks and clients; the container-stop event is injected, not a Docker test.
