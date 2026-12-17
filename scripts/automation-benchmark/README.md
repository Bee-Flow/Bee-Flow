# Check Automations before a rollout

See the [measured results](results.md) for the two-server comparison,
test conditions and limits.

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

## Check live progress across servers

Use this scenario when requests and long-lived responses can reach different
servers. It starts two APIs, PostgreSQL and a disposable `redis:7.4.11-alpine`
on the isolated loopback network. It accepts no external Redis address.

```bash
bash scripts/automation-benchmark/run.sh --cross-replica --smoke
bash scripts/automation-benchmark/run.sh --cross-replica
```

First a run and its stream share an API to check that the publisher's echo
produces no duplicates. Then the harness cuts only the second API's Redis
connection and starts one run per account. Each session watches the opposite
server. The disconnected subscriber must signal a gap and recovery. The
returning publisher must request a refresh on the healthy server. All
streams must stay open and each session must read its own completed run
during and after the interruption. Look for `redis_recovery` with 1,000
confirmed reads in a full run, or ten in smoke mode. The harness issues up
to 16 history requests at a time.

In `shared_test` one editor tests a colleague's workflow. The owner and
starter should see 18 events each. Another editor and the starter's second
tab scoped to a different workflow should receive zero events.

The load rounds use five streams in smoke mode or 500 in the full run.
Each start goes to the opposite server from the session's stream.
For both tests and live runs, every stream must see its own start, eight pairs
of step events in order and one end. A simulation must emit nothing. Check
`crossAudience` is zero, `sseComplete` equals `users` in each round, and
the final phase is `passed`. Run the mixed scenario separately.

## Chat, knowledge retrieval and traffic from a large organisation

The optional mixed scenario uses the same isolated database and server launcher.
It replaces the automation-only phases for this invocation. Run the following
commands separately on an otherwise idle host.

```bash
bash scripts/automation-benchmark/run.sh --two-servers --mixed --smoke
bash scripts/automation-benchmark/run.sh --two-servers --mixed
bash scripts/automation-benchmark/run.sh --two-servers --mixed --seconds 3600
```

| Workload | Smoke | Mixed |
| --- | ---: | ---: |
| Independent authenticated sessions | 5 | 1,000 |
| Shared documents / chunks | 100 / 110 | 100,000 / 110,000 |
| Concurrent direct chats requested | 4 | 100 |
| Ordinary API reads per second | 5 | 60 |
| Extra knowledge searches and app events per second | 1 each | 1 each |
| Chat ramp and simulated stream duration | 1 s | 20 s |
| Steady load interval | 8 s | 60 s by default, configurable from 30 to 3,600 s |

The harness seeds a published knowledge base belonging to the fixture organisation.
Each synthetic manual has one exact term and a deterministic 17-dimensional
embedding. One in ten has an adjacent passage. The preload in `provider.cjs`
runs only in the isolated benchmark server. It simulates the model adapter
and embedding inference, with a first text chunk due at 200 ms and another
chunk every 200 ms. CPU reranking is off. The actual session middleware,
access checks, chat route, streaming, storage, pgvector, full-text queries
and queue workers run normally. No paid inference or external endpoint is used.

The `search` phase checks a known match through `POST /api/kb/search` and reports
the number of document IDs returned per validation query from `pg_stat_statements`.
The `chat` phase warms a plain turn and a turn with an attached knowledge base.
In `mixed`, a quarter of chat requests attach the base. Each must produce a
matching source card. The client also checks actual streamed text and a final
`done` event. Chat timings cover all turns initiated during ramp and steady
load. Already started turns finish during drain. Ordinary reads use a fixed
schedule across list, detail, history, sharing, permissions and readiness.
One real app event per second runs eight inert steps. Every event must finish
once, in order, for the right owner. The harness waits for the queue to drain.

Read `apiMs`, `kbMs`, `chats.firstTextMs` and `withKb.firstTextMs` separately.
`firstTextExcludingProviderMs` subtracts each turn's measured synthetic
provider delay before computing percentiles. It still includes local transport
and client parsing. `queueMs` measures submission to actual run start.
`sampledModelStreams` counts active provider calls every 100 ms during steady
load. Check dispatch lag and delivered rate beside latency. A high lag means
the generator struggled to offer the intended load. Dropped requests,
timeouts, malformed streams and failed content checks count as failures.
The benchmark exits unsuccessfully on any unexpected failure. A passing run
checks correctness and reports measurements. Capacity depends on deployment
hardware, query distribution, document sizes and the actual model provider.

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
