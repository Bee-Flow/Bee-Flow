// @typecheck strict
// The bodies and queries of the run endpoints (routes/automation/runs.js),
// split out of it. Every schema is `.strict()`.
const { ExpectedRevision } = require('../../usecases/automation/editorDraft');
const { z, worded, orEmpty, typeError } = require('../../core/http/schemaParts');

// ── What a caller may send ──────────────────────────────────────────
//
// Every schema is `.strict()`, and on the LIST routes that is the point: a
// misspelled filter would be dropped, and a list that quietly drops a
// narrowing parameter answers a wider question than the one it was asked —
// the same failure the trigger-source check in crud.js exists to prevent.

/**
 * A body that also accepts no body at all (schemaParts' orEmpty), closed with zod's own wording.
 * @template {import('zod').ZodRawShape} S
 * @param {S} shape
 */
const bodyOf = (shape) => orEmpty(z.object(shape).strict());

/**
 * @param {string} name
 * @param {string} what
 */
const one = (name, what) => worded(`${name} is ${what}.`).trim().min(1, `${name} is ${what}.`).optional();
/**
 * Comma-separated on the wire; parseRunFilters splits it.
 * @param {string} name
 */
const list = (name) => worded(`${name} is a comma-separated list.`).trim().optional();
/**
 * @param {string} name
 */
const whole = (name) => z.coerce.number({ error: typeError({ invalid: `${name} must be a number.` }) })
    .int(`${name} must be a whole number.`).optional();

const STEP_TEXT = 'triggerStepId is the id of a trigger on this automation.';
const RESPOND_TEXT = 'respond is "created" or "finished".';
/**
 * When to answer (core/automationRunner/startCapped.mts): "created" answers
 * 202 { runId } as soon as the run exists, so the caller follows it by id;
 * "finished" (the default) waits for the end, up to the response cap.
 */
const Respond = z.enum(['created', 'finished'], { error: () => RESPOND_TEXT }).optional();
const StartRequestId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    'startRequestId is a new UUIDv4 for a single start.');
const RunStartQuery = z.object({ startRequestId: StartRequestId }).strict();
const RUN_SHAPE = {
    startRequestId: StartRequestId.optional(),
    // What the run ENTERS with — a form submission, an inbound message. The
    // runner reads it; this route only carries it.
    triggerPayload: z.unknown().optional(),
    triggerStepId: worded(STEP_TEXT).trim().min(1, STEP_TEXT).nullish(),
    respond: Respond,
};
const RunBody = bodyOf({
    expectedRevision: ExpectedRevision,
    ...RUN_SHAPE,
    // Handoff 5: the builder's Test button. A test run executes the WORKING
    // copy (unpublished changes included) and is marked is_test; without it a
    // manual run executes what is live.
    test: z.boolean({ error: typeError({ invalid: 'test is true or false.' }) }).optional(),
});

const PAUSES_TEXT = 'pauses is "real".';
const FROM_RUN_TEXT = 'answersFromRunId is the id of a run of this automation.';
const VALUES_TEXT = 'valuesFromRunId is the id of a finished run of this automation.';
const DryRunBody = bodyOf({
    expectedRevision: ExpectedRevision,
    ...RUN_SHAPE,
    // The web builder's Dry run: an approval or a form page pauses for the
    // author to answer, writes stay simulated (core/automationRunner/dryPause.mts).
    // Without it nobody is asked: approvals are auto-approved and pages
    // answered with blanks, marked and named in the reply's run.warnings.
    pauses: z.enum(['real'], { error: () => PAUSES_TEXT }).optional(),
    // "Restart with my answers": play the form answers and approval decisions
    // of an earlier run of this automation (routes/automation/dryRunAnswers.mts).
    answersFromRunId: worded(FROM_RUN_TEXT).trim().min(1, FROM_RUN_TEXT).max(200, FROM_RUN_TEXT).optional(),
    // Replay the original entry point and matching action receipts together.
    valuesFromRunId: worded(VALUES_TEXT).trim().min(1, VALUES_TEXT).max(200, VALUES_TEXT).optional(),
}).refine(
    (body) => !body.valuesFromRunId || (body.triggerPayload === undefined && !body.triggerStepId && !body.answersFromRunId && !body.pauses),
    { message: 'A preview with past values uses that run’s trigger and answers.' },
);

const SEED_TEXT = 'seedRunId is the id of a run of this automation.';
const PARTIAL_TEXT = 'mode is "only", "from" or "upTo".';
const LayerKey = z.string().trim().min(1).max(200).optional();
const PartialRunBody = bodyOf({
    layerKey: LayerKey,
    expectedRevision: ExpectedRevision,
    ...RUN_SHAPE,
    // An enum, not a fall-back: `upto` for `upTo` would run ONLY that step
    // instead of everything leading to it, and answer 200 either way.
    mode: z.enum(['only', 'from', 'upTo'], { error: () => PARTIAL_TEXT }).default('only'),
    // Re-run from a chosen run: take the replay from exactly that run (see
    // core/automationRunner/replaySeeding.seedReplayStateFromRun). Without
    // a seed run, replay is restricted to history from the same trigger.
    seedRunId: worded(SEED_TEXT).trim().min(1, SEED_TEXT).max(200, SEED_TEXT).nullish(),
    allowLiveUpstream: z.boolean({ error: typeError({ invalid: 'allowLiveUpstream is true or false.' }) }).optional(),
    planToken: z.string().min(1).max(128).optional(),
    confirmSideEffects: z.boolean({ error: typeError({ invalid: 'confirmSideEffects is true or false.' }) }).optional(),
});
// What a re-run from a chosen run would do, asked before doing it.
const RerunPlanQuery = z.object({
    layerKey: LayerKey,
    seedRunId: worded(SEED_TEXT).trim().min(1, SEED_TEXT).max(200, SEED_TEXT),
    mode: z.enum(['only', 'from'], { error: () => 'mode is "only" or "from".' }).default('only'),
    triggerStepId: one('triggerStepId', 'the id of a trigger on this automation'),
}).strict();

const SEARCH_TEXT = 'q is a search term of at most 100 characters.';
const TESTS_TEXT = 'tests is "include", "exclude" or "only".';
const testsFilter = z.enum(['include', 'exclude', 'only'], { error: () => TESTS_TEXT }).optional();
const RunsQuery = z.object({
    status: list('status'),
    triggerKind: list('triggerKind'),
    trigger: list('trigger'),
    mode: list('mode'),
    automationId: one('automationId', 'the id of an automation'),
    kind: one('kind', 'an automation kind'),
    since: one('since', 'an ISO timestamp'),
    until: one('until', 'an ISO timestamp'),
    cursor: one('cursor', 'the value a previous page returned as nextCursor'),
    limit: whole('limit'),
    // Handoff 5 Runs tab. `q`: run link, file name, person, words of the
    // outcome (runListing.buildRunSearch). `startedBy`: a user id, or "me".
    // `tests`: test runs in (default), out, or only.
    q: worded(SEARCH_TEXT).trim().max(100, SEARCH_TEXT).optional(),
    startedBy: one('startedBy', 'a user id or "me"'),
    tests: testsFilter,
}).strict();

const FacetsQuery = z.object({
    range: whole('range'),
    automationId: one('automationId', 'the id of an automation'),
    kind: one('kind', 'an automation kind'),
    mode: list('mode'),
    tests: testsFilter,
}).strict();

const TrendsQuery = z.object({
    from: z.iso.date(),
    through: z.iso.date(),
    mode: z.enum(['live', 'tests']).prefault('live'),
}).strict().refine(({ from, through }) => {
    const span = Date.parse(through) - Date.parse(from);
    return from >= '0002-01-01' && span >= 0 && span < 90 * 86_400_000 && Date.parse(through) <= Date.now();
}, { path: ['through'], message: 'Choose up to 90 days ending today or earlier.' });

const StreamQuery = z.object({
    automationId: one('automationId', 'the id of an automation'),
}).strict();

const CRON_TEXT = 'A cron expression is required — the schedule to preview.';
const SchedulePreviewBody = z.object({
    cron: worded(CRON_TEXT).trim().min(1, CRON_TEXT),
    tz: worded('tz must be a time zone.').trim().min(1, 'tz must be a time zone.').prefault('Europe/Amsterdam'),
    // Clamped rather than refused: asking for more previews than the builder
    // draws is not a mistake worth a 400.
    count: z.coerce.number().catch(3)
        .transform((n) => Math.min(Math.max(Math.trunc(n) || 3, 1), 5))
        .prefault(3),
    // schedule.skipHolidays (handoff 5): leave Dutch public holidays out, as
    // the scheduler does (automation/holidays.js).
    skipHolidays: z.boolean({ error: typeError({ invalid: 'skipHolidays is true or false.' }) }).optional(),
}).strict();

const ITEMS_TEXT = 'items is the list of notice items you were shown.';
/** The items a person was shown when they confirmed the one-time connections notice. */
const SeenBody = z.object({
    items: z.array(worded(ITEMS_TEXT).trim().min(1, ITEMS_TEXT).max(100, ITEMS_TEXT), { error: () => ITEMS_TEXT }).max(100, ITEMS_TEXT),
    // Confirmed in a chat with this agent (the automation is bound to it): who
    // may use the agent may confirm, without a share on the automation.
    agentId: worded('agentId is the id of the agent you asked.').trim().min(1).max(200).optional(),
}).strict();

module.exports = { StartRequestId, RunStartQuery, Respond, SeenBody, RunBody, DryRunBody, PartialRunBody, RerunPlanQuery, RunsQuery, FacetsQuery, TrendsQuery, StreamQuery, SchedulePreviewBody };
