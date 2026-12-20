---
title: Runs & log
---

# Runs & log

Every time an automation fired: what started it, what it did, and what went wrong. Opening
a run shows it step by step.

URL: `/app/studio/runs`. A single run is deep-linked with **`?run=<id>`** on that same
address (and `?step=<id>` inside it) — a query string, not a path segment, so one
address shape covers "the log" and "this run inside it".

**Tier:** Community. The section is gated on `automations` — the same mount as
Automations, Datatables and Forms — and `automations` is part of the free Community
core.

This is the only Studio section that is **about the past**. It has no *New* action (you
cannot make a run; you make an automation and it runs) and no colour of its own in the
rail, because a run is not one of the things you build. It does carry a count: your own
runs in the last 24 hours.

## "Log" means automation runs

Worth saying plainly, because the word promises more than the screen delivers. Bee Flow
has several logs — the audit trail (Admin → Compliance), agent conversations, app
action history, knowledge-base ingestion — and **none of them is here**. This section
holds automation runs and nothing else.

## Now running · last 24 hours

A strip above the table, on a fixed 24-hour window independent of the table's own range
chip. It distinguishes three answers that are easy to conflate:

- **Nothing has run in the last 24 hours** — read successfully, nothing there.
- **Could not read what is running** — explicitly *not* "nothing is running".
- **This server did not report per-automation activity** — the strip has nothing to show;
  the runs below are unaffected.

## My runs / Organisation

The scope switch is the point of the screen.

- It opens on **My runs** every time, deliberately not remembered. A remembered scope
  is browser state that outlives a permission: someone demoted last week would land on
  an organisation view that then refuses, and the screen would have to explain a
  refusal for a choice nobody made this session.
- **Both buttons are always offered.** The organisation scope is a separate endpoint
  behind an explicit `manage_automations` check, and the server is the authority. A
  client-side guess would either hide the switch from someone who has the permission or
  predict a refusal they can do nothing about.
- **A refusal does not silently fall back.** The switch stays where you put it, and the
  server's own sentence appears with a **Show my runs** way back.
- In the organisation scope the list **does not update by itself** — refresh to see new
  runs — and only the person who started a run can open it.

## Trends

In **Studio → Runs**, select **Trends** to compare each automation with the
preceding period of equal length. Choose **Live runs** or **Tests and dry
runs** and a range of up to 90 UTC calendar days, ending today or earlier.
The scope switch works as it does in the log. **Refresh** updates the report.

- **Runs started** counts a run and its resumptions once, on the day the
  original run started. The last part determines its outcome.
- **Failure rate** divides failures by finished runs. Partial results count
  as finished and are listed separately. Work still in progress or waiting
  for a reply stays out of that calculation.
- **Average duration** adds recorded execution time across resumptions,
  excluding pauses between them. A missing measurement stays unknown.
- **Queue wait (p95)** shows the total queue wait at or below which 95% of
  measured finished runs fell. **Queued now** and the age of the oldest
  waiting run cover the current queue, including older work outside the range.
- **Most frequent failed step** identifies a recurring failure by step ID.
  An earlier failed attempt that later succeeded does not count.

Sort by failure rate to see which workflows need attention or by increase in
duration to find slowdowns. Switch back to **Run log** to investigate an
individual run.

## The table

Seven columns: **Outcome**, **What ran**, **What happened**, **Started**, **Took**,
**Started by**, and the row actions.

Filters above it:

- **Outcome chips** — All · Success · Failures · Running · Awaiting · Stopped.
- **Range** — 24h · 7d · 30d · All.
- **Live runs / Tests only / Live runs and tests.**
- **Filter by trigger**, **filter by automation**, and a box to **paste a run link or
  id** to jump straight to it.

"Started by" is written as a sentence, not a machine word: *On a schedule*, *Started by
hand*, *Test run*, *Someone filled in the form*, *An app event*, *Asked from chat*, *A
webhook — another system called this*.

## One run

A full-screen view: an execution bar on top, a step-by-step **timeline** beside the run
replayed on a read-only canvas. The timeline answers "in what order, and where did it
stop"; the canvas answers "where in the flow". Selecting a step in either selects it in
both, and in the URL.

While a run is live its steps stream in and the canvas tints in real time without
resetting your zoom or scroll.

From the bar: **Retry** on a failed run (it uses the automation as it is *now*),
**Stop it** on a running one, and **Approve** / **Reject** on a run waiting for a
decision. Retry and approve **open the run they start** rather than dropping you back
on the list to hunt for it. There is also a copy-link action that yields the `?run=`
address of the run you are looking at.

## Where to next

- [Features → Automations](../features/automations.md) — the automations that produce
  these runs.
- [Approvals](approvals.md) — the decisions a paused run is waiting on.
