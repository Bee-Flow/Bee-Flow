# Check Automations before a rollout

Run from a clean Linux checkout with Node 22, Bash, Docker and the server
dependencies installed. Use a local Docker engine that can run the host's
Node binary in the Debian-based PostgreSQL image. Keep `server/.env` out of
this checkout. Reserve enough local disk space for the images and the test
database. Docker's `vfs` driver can use over 15 GB for the Nextcloud layers.

```bash
npm ci --prefix server
bash scripts/automation-benchmark/run.sh --smoke
bash scripts/automation-benchmark/nextcloud.sh
bash scripts/automation-benchmark/run.sh
bash scripts/automation-benchmark/run.sh --two-servers
```

The launchers accept no target URL, database or account. They start empty,
disposable services without published ports. The read-only client shares
only the service container's isolated network namespace. Docker may pull
`pgvector/pgvector:pg15` and `nextcloud:33-apache` first. Credentials are
generated for this invocation. On exit the service is stopped and its
temporary data is discarded. Docker's image cache remains.

By default one API process handles all requests. `--two-servers` starts
two API processes with one PostgreSQL instance on the same host. The core
database pool budget stays at 40 connections, split equally. The two tabs
saving each revision go to different servers. Each event stream stays with
the server handling that user's starts. Both servers run the background
workers. Use `--two-servers --smoke` for a short check.

## Read the result

`run.sh` writes one JSON object per phase. Check the exit status **and** the
last `passed` record. A missing phase or a nonzero exit requires investigation.
The smoke run uses five accounts. The full run exercises these cases.

| Phase | Work | Required outcome |
| --- | --- | --- |
| Migration and fixtures | A fresh database, 500 independent sessions, 500 unrelated groups, a sharing owner and a user in another organisation | 10,040 workflows, 25,000 past runs and 501 waiting runs |
| Reads | 5,000 requests across ten routes with up to 16 in flight, then a burst of 500 | Each account sees the right roles, definitions, history and active run. Another tenant's workflow returns 403 |
| Editor | Two simultaneous saves of the same revision per account, with up to 16 pairs in parallel | Exactly one save and one 409 per pair. Reload returns the winning title and step. All published copies stay unchanged. Run-only and view-only edits return 403 |
| Executions | 500 open event streams per round. 500 tests, 500 live runs and 500 simulations. Up to 16, 64 and 16 start requests in flight respectively | Unique acknowledgements, correct owner, persisted run and eight completed data steps. The live and test streams deliver every step in order to the right user. Simulations stay off the stream |
| App events | 500 events and then 1,500 events. Twelve claimed items per round are made eligible for recovery before admission | Every event starts once in its own workflow, in the order committed to that subscription. No pending delivery or running marker remains |
| Schedules | 500 already-due slots | The real timer drains the work and advances every slot. Each workflow executes once |
| Membership | One unchanged session across every replica. Change groups, the local role policy, log rights and the account status | Only a local administrator gains owner access. A log grant alone keeps the view share. Removing author rights blocks saves, creation, tests, step creation and builder sessions immediately. A published Run share and the forms directory keep working. Removing the share returns 403. Suspension ends access |

The scenario uses the production migrations, HTTP endpoints, session code,
run engine, database queue and background workers. A fixture establishes the
sessions locally. API starts use eight inert `set` steps. The app-event phase
enters at the queue commit and intentionally skips the normal wakeup. It
simulates an expired lease before admission. It does not kill the worker
during an external write. No real email, model call or customer data is used.

Duration fields ending in `Ms` are milliseconds. Fields ending in `Sec` are
seconds. Percentiles use nearest ranks. Compare like phases on an otherwise
idle host. The read timer includes the response body. SQL totals include
server background work during the interval. Memory is the peak sampled sum of API process RSS,
excluding PostgreSQL and the load generator. `sampledWorkers` counts runner
instances observed with an active claim. A short job can finish between samples. In the two background phases,
`waitForTickMs` includes setup through the first start and `processingMs` runs
from that start to the last completion. Their sum is `totalMs`. Use the total
when choosing a user-facing service target.

## Check a real Nextcloud provider

`nextcloud.sh` installs Nextcloud 33 with SQLite in a temporary filesystem.
The client runs the Bee Flow scope guard, provider clients, sample lookup
and trigger pollers against local OCS, WebDAV and CalDAV endpoints. The
account directory, resource selections and subscription cursors are
in-memory fixtures. The three named accounts exercise the following cases.

- 51 notifications in order across Nextcloud's 25-item list limit, an empty
  repeat poll and an unrelated user.
- Two shared folders, a hidden-only page, a combined file activity, a
  restricted preview, a changed folder selection and a disabled connection.
- Two calendars, a cancellation, a series that began yesterday and twelve
  hourly series. Exactly 241 occurrences are eligible. A change in calendar
  access blocks the previously queued payload before admission.

Expect three `OK` lines and exit status zero. Inspect any fallback or timeout
even when assertions pass. A login name may differ from the DAV user ID
on LDAP-backed installations.

## Decide what to test on staging

The two launchers measure different paths. A passing run covers the
selected Bee Flow API processes with local PostgreSQL and a separate, small
Nextcloud provider fixture. For a customer installation, repeat representative work
with its normal authentication, group sizes, deployment topology and
provider latency. Measure queue age, response percentiles, reconnects,
external rate limits and database pool wait. Include a service restart,
a long provider outage and a change of ownership. Establish acceptance
criteria with the deployment team before enabling workflows that send or
modify data.
