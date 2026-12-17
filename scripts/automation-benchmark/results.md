# Bee Flow capacity and live automation updates

## Week 1 · one hour of mixed traffic per version

The original server and the week 1 server both met the whole-hour goals
of an ordinary API p95 below 300 ms and fewer than 0.1% unexpected failures.
The original server exceeded 300 ms in minutes 2, 21 and 25. Every minute
stayed below that threshold after the changes.

Both runs sustained 60 ordinary reads per second. The largest observed change
was in retrieval. The document check now asks PostgreSQL for IDs in the
authorised knowledge bases that also appear in the candidate set. In the
40-search preflight it returned 12 IDs per validation on average, down from
100,000. This counts rows returned to the application. Disk I/O was not measured.
Combined peak API memory fell by 38.8%.

### Latency in milliseconds

| Path | Before p50 | Before p95 | Before p99 | Week 1 p50 | Week 1 p95 | Week 1 p99 | Change in p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary API | 19.4 | 176.5 | 361.9 | 14.2 | 41 | 127.4 | -76.8% |
| Extra knowledge searches | 152.6 | 346.2 | 504.3 | 19.4 | 46.6 | 118.4 | -86.5% |
| Chat to first text | 303.2 | 566.3 | 835.1 | 253 | 313.5 | 408.6 | -44.6% |
| Chat to first text with knowledge | 406.5 | 654.4 | 904.2 | 260.3 | 326.7 | 428.3 | -50.1% |
| First text excluding provider delay | 93.7 | 358 | 627.5 | 52.7 | 111.1 | 206.6 | -69.0% |
| Simulated provider to first text | 200 | 231 | 292 | 200 | 201 | 210 | -13.0% |
| Whole chat | 20171.5 | 20464.9 | 20730.7 | 20073 | 20157.2 | 20296.3 | -1.5% |
| Queue to job start | 2311 | 4519 | 4773 | 1925 | 4155 | 4292 | -8.1% |
| Job execution | 92 | 318 | 565 | 73 | 178 | 366 | -44.0% |
| Load generator dispatch lag | 0 | 1.9 | 26.4 | 0 | 0.6 | 3.1 | -68.4% |

First text is the first non-blank answer visible to the client. For the
adjusted row, each turn's measured provider delay was subtracted before
computing percentiles. The remainder includes local transport and parsing.
The simulated model streamed for 20 seconds. This explains the much smaller
change in whole-chat time. Jobs still waited about four seconds at p95
before execution. These measurements do not establish a real provider's
capacity or a production service guarantee.

### Work completed

| Measure | Original | Week 1 |
| --- | ---: | ---: |
| Ordinary API reads | 216,000 | 216,000 |
| Extra knowledge searches | 3,600 | 3,600 |
| Completed chat turns | 17,924 | 18,022 |
| Turns with checked citations | 4,481 | 4,506 |
| Total requests including chat turns | 237,524 | 237,622 |
| Unexpected failures | 0 | 0 |
| Completed background jobs | 3,600 | 3,600 |
| Mean active model calls | 99.1 | 99.6 |
| Peak active model calls | 100 | 100 |
| Document rows per validation query | 100,000 | 12 |
| Peak API RSS in MiB | 3,490 | 2,137 |
| Minutes with ordinary p95 at or above 300 ms | 3 | 0 |
| Worst minute p95 in ms | 341.6 | 131.6 |

One in four turns used the shared knowledge base. The 100 chat slots
started a new turn after the previous one ended, which explains the
difference in completed turns. Totals include the ramp and drain for chats.
The fixed-rate reads, searches and background submissions ran for 3,600
seconds. Background jobs are counted separately from HTTP requests. Each
ran eight inert steps. All 60 minute records, session counts, search matches,
citations, task counts and final success records were checked for each run.

### Reproduce the comparison

The starting revision was `1c8eb2fce7170d5ee1614d68650546c4612c12d9`.
The second tree included the week 1 capacity changes only. The two launches
used identical benchmark code, server dependencies and two API processes
with a core pool cap of 20 each. The test used Node 22.23.5, PostgreSQL
15.20 with pgvector, Linux on AMD EPYC 9V74 and a shared allowance of four
CPU cores and 16 GiB RAM for the database, servers and client. RSS is the
sum of the two API processes sampled every 100 ms. Both databases were new.

1. Prepare the original revision and a candidate copy. For the exact
   comparison use the first patch in the accompanying results bundle
   (`01-capacity.patch`) on the candidate. For a new comparison use the
   revision you want to evaluate. Install the candidate's server dependencies
   on both trees and copy its `scripts/automation-benchmark/` into the
   original checkout.
2. On each tree run `bash scripts/automation-benchmark/run.sh --two-servers --mixed --seconds 3600`.
   Run them separately with the same Docker image on an otherwise idle host.
3. Require exit status zero and a final `passed` record. Compare the
   `mixed`, `app_event` and `search` records and the per-minute reports.
   See the [workload description](README.md#chat-knowledge-retrieval-and-traffic-from-a-large-organisation).

The Docker image was `pgvector/pgvector@sha256:a5d6858530e7969de86f546e075b1abb7fb875d002a7b3053154576ab7811a1a`.
The SHA-256 of the concatenated benchmark `*.cjs` files and `run.sh` in
C filename order was `12de9d3a2f5fc6a869311b801754d0ee9bacd8a0ff7c22706306b12083c6e8cf`.

These are single runs in sequence with synthetic users, predictable search
terms, 100,000 documents, 110,000 chunks and simulated model and embedding
calls. The 1,000 accounts represent authenticated sessions sharing the
load. Only the model calls had a concurrency target of 100. Repeat on
staging with representative content, upstream limits and network latency
before sizing a customer deployment.

## Week 2 · live automation progress on two servers

Run `bash scripts/automation-benchmark/run.sh --cross-replica` on the week 2
tree. This is a separate test with PostgreSQL, Redis 7.4.11 and two API
processes. Each start reached the opposite API from the viewer. The
launcher opened all 500 authenticated streams before dispatching work in
each round. Every workflow ran eight inert steps.

| Round | Maximum starts in flight | Successful runs | Events delivered | Complete streams | Wrong audience | Start acknowledgement p95 | Start to final update p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Test | 16 | 500 | 9,000 | 500 | 0 | 216.9 ms | 406.1 ms |
| Live | 64 | 500 | 9,000 | 500 | 0 | 777.6 ms | 1,645.2 ms |
| Simulation | 16 | 500 | 0 | 500 | 0 | 215.1 ms | No updates expected |

Each run had a unique acknowledgement and one stored result with the right
owner. The two visible rounds delivered all 18 events per viewer in order.
No stream disconnected during a round. The last column includes the start
request and the execution itself. The 300 ms goal above applies to ordinary
reads. A burst of workflow starts has different costs.

The same invocation checked three more scenarios before these rounds.

- On the originating API the Redis echo produced no second copy.
- After cutting only the second API's Redis link, 250 workflows started on
  each API. All 500 streams remained open. Each session read its own completed
  run on the opposite API during and after the interruption. All 1,000 reads
  passed with up to 16 in flight. The disconnected subscriber signalled loss
  and recovery. The returning publisher requested a refresh without replaying
  the missing steps.
- For a shared workflow, the owner and starter each received 18 events.
  An unrelated editor and the starter's other workflow tab received zero.

Redis Pub/Sub provides best-effort delivery. Readers use stored
history to close gaps. The test does not cover a simultaneous database
outage, a full cluster restart, or traffic through a production proxy.
See [deployment settings](../../server/automation/README.md#live-progress-on-multiple-servers).

## Separate check · simultaneous reads

An open stream and a user starting a request at the same time as 499 other
users put different demands on the server. Run
`bash scripts/automation-benchmark/run.sh --two-servers` without Redis to
measure this case. The same week 2 launcher and dependencies ran against the
original server and the final server, in three pairs. The final server ran
first in pairs one and three. Each invocation started from a fresh database.
The read phases ran in isolation. The mix covers ten automation routes
including history and an expected 403 for a workflow in another organisation.
There are no chats or knowledge searches during this test.

| Requests per pass | In flight | Original p95 values in ms | Final p95 values in ms | Median p95, original | Median p95, final |
| ---: | ---: | --- | --- | ---: | ---: |
| 5,000 | 16 | 106.9, 115.2, 108.2 | 99.2, 116.8, 102.4 | 108.2 ms | 102.4 ms |
| 500 | 500 | 1,490.9, 1,685.1, 1,566.4 | 1,595.9, 1,559.3, 1,640.4 | 1,566.4 ms | 1,595.9 ms |

The burst median rose 29.5 ms (1.9%). The observed ranges overlap and the
direction changed between pairs. Three runs per version give no clear
evidence of improvement in this case. Budget about 1.6 seconds for p95 in
this specific burst on the test host. Validate a customer's peak arrival
pattern separately from the fixed-rate workload before promising response
times.
