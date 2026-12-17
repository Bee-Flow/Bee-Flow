# Operating Automations

Use this guide when enabling Automations for an organisation, changing
worker capacity or investigating a delayed run. The [builder guide](../../docs/docs/features/automations.md)
and [test modes](../../docs/docs/features/automation-testing.md) explain the user experience.

## Prepare a rollout

1. Inventory active workflows, owners, schedules, pending approvals and
   provider subscriptions. Agree on a test tenant, acceptable start delay,
   expected burst size, retention and a rollback window.
2. Back up PostgreSQL and verify that the deployment can restore the matching
   encryption keys. Let running work drain. Stop the previous generation of
   API writers and workers before changing the queue and Talk delivery schema.
   Older workers do not use the new receipts or stage checks.
3. From `server/`, run `npm run db:migrate` with the target deployment's
   normal configuration. Resolve reported failures before starting traffic.
   If a required migration times out on a lock, check the blocking transaction
   with the database administrator and repeat the migration. The automation
   store retries initialization after a failure.
4. Start the same build and keys on every replica. Check `/api/ready`, a
   manual dry run and a scheduled read from the test tenant. Recheck the
   active workflow count, oldest pending event and provider errors. Keep
   previously interrupted writes under review until their destination state
   is known.
5. Roll back as a coordinated change. Stop workers first. A database restore
   also restores old subscriptions and pending work, and cannot undo an email
   or a file change. Reconcile deliveries with external systems before resuming.

## Check permissions

Use the same session on two API replicas. Change group membership and the
organisation's built-in and custom role assignments between requests.
Check both the newly granted right and its withdrawal.

- Verify the account is active and the feature is enabled. Within an
  organisation, expect `use_automations` for creating, modifying or testing
  a working copy through the builder, AI tools or MCP. Check the workflow
  role separately. Personal installations without an organisation retain
  their existing authoring path.
- Give a colleague a Run share only. Confirm that they can start the
  published version and see their own result. They should receive no draft
  or private builder conversation. Approvals and form submissions depend on
  their own recipient or audience checks.
- Give another member `manage_automations`. Check the organisation log.
  Workflow control requires an actual administrator in that organisation
  with this permission or a specific workflow grant.
- Check the directory with `use_forms` alone. The editor in Studio needs
  `use_automations` as well. Remove either permission on one replica and
  verify the decision on the other. Check the answers table's grade and
  visitor audience independently of both.

## Check a Nextcloud tenant

Use two ordinary accounts with different selections and an administrator.
Check their actual connector or SSO sessions. Include a directory account
whose login name and DAV user ID differ, if the installation has one.

- Verify what each account can select, preview, test and publish. Change a
  folder or calendar selection while an event is waiting. Verify the new
  access decision before allowing automatic writes.
- Test a direct Run share and a group View share on the same workflow.
  Remove the group, then the direct share. Check history, open tabs and live
  indicators. Repeat with `manage_automations` granted in another organisation.
- Reassign a workflow to another owner. Check the new credentials, event
  subscriptions, pause state and next scheduled time. Test with a duplicate
  provider notification, a disconnected account and an expired credential.
- For Nextcloud Talk, check decisions on the current card and approval
  stage. For forms, use separate visitor sessions, including coworkers behind
  one proxy. Try a connection interruption while submitting a page.
- Rehearse rate limits and provider pagination with the customer's data
  volumes. Outlook and Nextcloud Mail stop when they cannot establish a
  safe page boundary. Reconcile the provider history before resetting a
  position. Calendar recurrence expansion depends on the DAV server.

## Capacity and timing

Size for workflows started per minute, steps per run, external latency and
the number of open clients. An installation with 500 accounts can have a
quiet afternoon and a large peak at the start of a shift. Spread schedules
where possible. Reserve database and provider capacity for interactive work.

| Component | Default | Scope |
|---|---|---|
| Schedule checks | Every 60 s | Five concurrent runs per worker across primary and additional schedules. Each pass refills free slots for up to 45 s or 1,000 claims. A run can outlive a pass. |
| Provider polling | Every 30 s | One active pass under a database lock. Ordinary polling subscriptions age for 60 s between checks. Five consecutive failures extend this to 15 min. Provider-specific intervals can be longer. |
| `AUTOMATION_POLL_BATCH_SIZE` | 250 | Due subscriptions per pass, from 1 to 500, oldest considered first |
| `AUTOMATION_POLL_CONCURRENCY` | 6 | Independent accounts per pass, from 1 to 24. Polls within one account run in sequence. |
| `AUTOMATION_SOURCE_POLL_MAX_CALLS` | 40 | Tool-call budget for declared integration sources per pass, minimum 1. Built-in provider pollers have separate limits. |
| `AUTOMATION_EVENT_CONCURRENCY` | 6 | Event runs in flight per worker, from 1 to 24 |
| `AUTOMATION_EVENT_RECOVERY_MS` | 5,000 | Check for waiting deliveries per worker, from 1,000 to 60,000 ms. Normal producers also wake workers. |
| Run timeout | 5 min | Per workflow, up to 1 h. Stale claims use a 6 min floor and a 1 min buffer beyond the configured timeout. |
| `AUTOMATION_RUN_TRIGGER_RPM` | 30 | Start requests per user per minute. Schedule previews have a separate `AUTOMATION_SCHEDULE_PREVIEW_RPM` budget, also 30. |

For example, 500 eligible subscriptions at 250 per pass require at least
two passes. Slow network calls, retry intervals and the source call budget
can extend this. Raising concurrency increases demand on PostgreSQL,
Nextcloud and other providers. Set `DB_POOL_PROCESSES` to the peak process
count including rollout overlap. The core pool cap (`DB_POOL_MAX`) shares
the [deployment budget](../../docs/docs/self-hosting/env.md#database)
with any Studio pool. Measure pool wait and provider throttling after each change.

### Live progress on multiple servers

For immediate progress on any replica, give every process the same Redis
service (`REDIS_URL`), PostgreSQL database, `SESSION_SECRET` and
`MASTER_ENCRYPTION_KEY`. Allow Redis Pub/Sub on `bf:runs:v1:*`. Each
process adds one subscriber connection. Redis Pub/Sub spans database
numbers. Use a different master key for each independent installation.
Disable reverse proxy buffering for
`GET /api/automation/_runs/stream` and allow long-lived responses. Starts
and streams can reach different servers. Keep affinity during a rolling
upgrade until every server supports the relay.

The originating server sends local progress first. It publishes encrypted
metadata, omitting inputs, outputs, summaries and raw error messages. Each
receiving server forwards the event only to the owner and the person who
started the run, subject to the stream's workflow filter. Only the origin
can trigger internal follow-up work and project feed writes.

PostgreSQL holds the authoritative result. Redis Pub/Sub has no replay.
Studio refreshes the selected view after reconnects or detected message gaps.
If Redis drops, local events keep flowing. The affected API sends a named
`runs.delivery` frame with `live: false`. Studio spreads refreshes over
the next few seconds and checks stored progress every 15 seconds in the
run list until delivery resumes. An isolated publisher can only notify
healthy peers of its missed updates once it reconnects. A declared
multi-process installation without Redis uses the same fallback. A
single server needs no Redis for its own live updates.
To verify a deployment pattern, run the [two-server test](../../scripts/automation-benchmark/README.md#check-live-progress-across-servers).

## Delivery and recovery

- Polling commits matching encrypted payloads and the cursor together.
  Push notifications can enqueue independently. Removing a subscription
  removes its pending deliveries and receipts.
- Nextcloud 33 lists the newest 25 pending notifications. When that list
  leaves a gap after the cursor, each poll checks up to 200 IDs with the
  account's `notifications/exists` endpoint and reads up to 25 older items
  for that account. A backlog can take several polls. Dismissed notifications
  are no longer available. A failed lookup leaves the cursor in place.
- A worker reserves the oldest outstanding item of a subscription for two
  minutes. A run consumes the reservation when the run row is committed.
  An interrupted handoff before that point can be reclaimed. A pre-start
  failure can back off for up to 15 min. A retired subscription or denied
  event can be discarded. Parallel workflows can finish out of order.
- An event must enter a run within 24 h of queueing. The hourly privacy
  sweep removes expired items even when the automation module is disabled.
  Physical cleanup can lag expiry, especially after downtime.
- Arrival receipts hold a hash for 48 h for `mail.new` from Gmail, Outlook
  and Nextcloud Mail and `file.new` from Google Drive and OneDrive. Changes
  such as edits, labels and calendar updates can legitimately repeat.
- Signed webhook delivery and the run are committed together. A form
  submission uses its own 24 h receipt. An interrupted form reservation
  can be replaced after five minutes. Reopening an answer also requires
  the original proof, visitor and a valid session. Run and form retention
  are separate from these receipt windows.

The database protects run admission. A provider can accept a write and fail
to return a response. Before restarting a workflow, check the last run and
the destination. Use provider idempotency keys or stable business references
when available. Avoid deleting a lease, rewinding a cursor or replaying an
entire batch as a first response to a delay.

## Monitor without collecting payloads

These read-only queries are for an authorised database operator. They
return counts and timing across the installation. Keep their results in
the operations environment.

```sql
SELECT count(*) AS pending,
       count(*) FILTER (WHERE available_at <= now()) AS available,
       count(*) FILTER (WHERE attempts > 1) AS retried,
       count(*) FILTER (WHERE queued_at <= now() - interval '24 hours') AS expired,
       now() - min(queued_at) AS oldest_age
FROM automation_event_deliveries;

SELECT provider, mode, count(*) AS subscriptions,
       count(*) FILTER (WHERE consecutive_failures >= 5) AS backing_off,
       min(last_polled_at) AS oldest_poll
FROM automation_event_subscriptions
GROUP BY provider, mode
ORDER BY provider, mode;

SELECT count(*) AS due_primary, now() - min(next_run_at) AS oldest_delay
FROM automations
WHERE is_active AND NOT is_draft AND deleted_at IS NULL
  AND trigger_type = 'schedule' AND next_run_at <= now();

SELECT count(*) AS due_additional, now() - min(s.next_run_at) AS oldest_delay
FROM automation_schedules s JOIN automations a ON a.id = s.automation_id
WHERE a.is_active AND NOT a.is_draft AND a.deleted_at IS NULL
  AND s.next_run_at <= now();
```

Watch trends across intervals. The available count includes items behind a
busy workflow. A push-only source may never have a poll time. If queue age
keeps rising, check worker health, provider latency, pool wait, subscription
errors and the current owner's grants. Alert well before the admission
deadline. Use the affected account's history to review partial outcomes,
pending decisions and failed runs. Keep payloads, connections, signed URLs,
visitor proofs and cookies out of tickets and dashboards.

## Rotate the master key

The queue uses the deployment's `MASTER_ENCRYPTION_KEY` with the organisation
context where present. During a maintenance window, stop writers, pollers and
consumers on every replica. Back up the database and retain both keys securely.
Supply the old and new secrets to the maintenance process as described in
[the rotation script](../scripts/rotateMasterKey.js). Its advisory lock
serialises rotations. It does not stop the application from writing.

The script processes queued events in bounded batches. It can resume after
an interruption with the same pair of keys. An unreadable envelope or a
changed row requires investigation. Keep traffic stopped until the script
succeeds, then promote the new key everywhere together. Verify a pending
delivery and the connections before retiring the previous key. Preserve
the material needed to restore older backups according to your key policy.

## Rehearse before enabling customer writes

Follow the [isolated benchmark guide](../../scripts/automation-benchmark/README.md).
Run the smoke scenario first. Repeat the full test with representative CPU,
memory and database limits and with the intended replica count. Review read
and start percentiles, queue age, rejected requests, peak memory and
reconnects. The scripted workflows run eight local data steps. Validate
actual provider latency, user permissions, reverse proxies, large files,
network losses and business actions separately on staging.
