// @typecheck strict
/**
 * Request schemas of routes/cowork.js (see the header there for what they close).
 * Kept apart so the route file stays what it is: the routes.
 */

const { z, typeError, datetimeWithOffset } = require('../utils/zod');
const { worded } = require('../core/http/schemaParts');
const { TRIGGER_TEXT, NEXT_RUN_TEXT } = require('../usecases/coworkTexts');
const { isAddress, MAX_ADDRESS, MAX_RECIPIENTS } = require('../core/cowork/taskSetup.mts');

const VALID_REPEAT_INTERVALS = new Set([
    'hourly', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly',
]);
const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// ── Request schemas (see the header) ────────────────────────────────

/** A body that also accepts no body at all: Express 5 leaves `req.body` undefined then. @template {import('zod').ZodRawShape} S @param {S} shape */
const bodyOf = (shape) => z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object(shape).strict());

/**
 * '' from a cleared form field means the same as null.
 * @param {import('zod').ZodNullable<import('zod').ZodString> | import('zod').ZodNullable<import('zod').ZodEnum<{ [x: string]: string; }>>} schema
 */
const blankIsNull = (schema) => z.preprocess((v) => (v === '' ? null : v), schema);

// An unknown zone would make the runner's Intl.DateTimeFormat throw on every
// tick — a schedule that silently never runs. Reject it at the door.
/**
 * @param {string} value
 */
function isKnownTimezone(value) {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
        return true;
    } catch (_) {
        return false;
    }
}

const REPEAT_TEXT = `repeatInterval is one of ${[...VALID_REPEAT_INTERVALS].join(', ')}, or null.`;
const repeatIntervalField = blankIsNull(
    z.enum([...VALID_REPEAT_INTERVALS], { error: () => REPEAT_TEXT }).nullable(),
);

// A weekday is its three-letter token or (a start of) its English name:
// `mon`, `Monday`, `tues`. `slice(0, 3)` alone also let `month` and
// `sunshine` through, and dropped `ma`/`di` without a word.
const DAYS_TEXT = 'daysOfWeek is a list of weekdays (sun, mon, tue, wed, thu, fri, sat), or null.';
const weekday = worded(DAYS_TEXT).transform((v, ctx) => {
    const word = v.trim().toLowerCase();
    const name = word.length >= 3 ? DAY_NAMES.find((d) => d.startsWith(word)) : null;
    if (!name) {
        ctx.addIssue({ code: 'custom', message: `"${v}" is not a weekday. ${DAYS_TEXT}` });
        return z.NEVER;
    }
    return name.slice(0, 3);
});
// An EMPTY list means "no day restriction", which is stored as null.
const daysOfWeekField = z.array(weekday, { error: typeError({ invalid: DAYS_TEXT }) }).nullable()
    .transform((list) => (list && list.length > 0 ? Array.from(new Set(list)) : null));

const TIME_TEXT = 'timeOfDay is a 24-hour time like 09:00, or null.';
const timeOfDayField = blankIsNull(worded(TIME_TEXT).regex(/^([01]\d|2[0-3]):[0-5]\d$/, TIME_TEXT).nullable());

const TZ_TEXT = 'timezone is an IANA zone name like Europe/Amsterdam.';
const timezoneField = blankIsNull(
    worded(TZ_TEXT).refine(isKnownTimezone, { error: (iss) => `Unknown timezone: ${iss.input}` }).nullable(),
);

// Which apps THIS item may use. `null` means "no per-item restriction", i.e.
// fall back to the user's workspace-wide list — the behaviour every schedule
// had before the column existed. An EMPTY array is a real answer ("this one
// may use nothing") and must not collapse to null.
const APPS_TEXT = 'enabledApps is a list of app ids, or null.';
const enabledAppsField = z.array(worded(APPS_TEXT), { error: typeError({ invalid: APPS_TEXT }) }).nullable()
    .transform((list) => (list === null ? null : Array.from(new Set(list.map((v) => v.trim()).filter(Boolean)))));

// What starts an item. `filter` has the shape of the automation app-event
// trigger's filter (gmail: from, to, subjectContains, labelIds, hasAttachment,
// excludeFromSelf ...; msgraph: mailbox 'me' or a shared address, plus its
// fields), and is interpreted by the same matchers, so unknown keys are kept.
const TRIGGER_KIND_TEXT = "triggerKind is 'schedule' or 'app_event'.";
const MAX_FILTER_BYTES = 4000;
const triggerField = z.object({
    provider: z.enum(['gmail', 'msgraph'], { error: () => TRIGGER_TEXT }),
    event: z.literal('mail.new', { error: () => TRIGGER_TEXT }),
    filter: z.record(z.string(), z.unknown(), { error: () => 'trigger.filter is an object.' })
        .refine((f) => JSON.stringify(f).length <= MAX_FILTER_BYTES, { error: 'trigger.filter is too large.' })
        .nullish(),
}, { error: typeError({ invalid: TRIGGER_TEXT }) }).strict();

const TITLE_TEXT = 'Title is required.';
const PROMPT_TEXT = 'Prompt is required.';
const scheduleFields = {
    title: worded(TITLE_TEXT).trim().min(1, TITLE_TEXT).max(500, 'A title is at most 500 characters.'),
    prompt: worded(PROMPT_TEXT).trim().min(1, PROMPT_TEXT),
    nextRunAt: worded(NEXT_RUN_TEXT).regex(datetimeWithOffset, NEXT_RUN_TEXT).optional(),
    triggerKind: z.enum(['schedule', 'app_event'], { error: () => TRIGGER_KIND_TEXT }).optional(),
    trigger: triggerField.nullish(),
    repeatInterval: repeatIntervalField.optional(),
    // Open text on purpose: see the header.
    modelTier: worded('modelTier names a model tier.').trim().max(100, 'modelTier is at most 100 characters.').nullish(),
    timezone: timezoneField.optional(),
    daysOfWeek: daysOfWeekField.optional(),
    timeOfDay: timeOfDayField.optional(),
    agentId: worded('agentId names one of your agents.').trim().max(200, 'agentId is at most 200 characters.').nullish(),
    enabledApps: enabledAppsField.optional(),
};

// What the confirmation of a new task sends with it (usecases/coworkSetup.mts): whether it is to get fixed steps, who
// it sends to ("me" and e-mail addresses) and whether its owner sees each message first.
const SETUP_TEXT = 'setup is { steps?: true or false, sendsTo?: a list of "me" and e-mail addresses, askFirst?: true or false }.';
const SENDS_TO_TEXT = `setup.sendsTo is a list of at most ${MAX_RECIPIENTS + 1} entries: "me", or an e-mail address.`;
const recipient = z.string({ error: SENDS_TO_TEXT }).trim().max(MAX_ADDRESS, SENDS_TO_TEXT)
    .refine((v) => v.toLowerCase() === 'me' || isAddress(v), { error: SENDS_TO_TEXT });
const setupField = z.object({
    steps: z.boolean({ error: SETUP_TEXT }).optional(),
    sendsTo: z.array(recipient, { error: SENDS_TO_TEXT }).max(MAX_RECIPIENTS + 1, SENDS_TO_TEXT).optional(),
    askFirst: z.boolean({ error: SETUP_TEXT }).optional(),
}, { error: typeError({ invalid: SETUP_TEXT }) }).strict();
// PUT /:id/setup: let the AI work it out every run ('ai'), or back to the steps it had ('steps', its Undo).
const MODE_TEXT = "mode is 'ai' or 'steps'.";
const SetupModeBody = z.object({ mode: z.enum(['ai', 'steps'], { error: MODE_TEXT }) }).strict();

const CreateBody = z.object({
    ...scheduleFields,
    startNow: z.boolean({ error: typeError({ invalid: 'startNow is true or false.' }) }).optional(),
    setup: setupField.optional(),
}).strict().superRefine((b, ctx) => {
    const issue = (/** @type {string} */ path, /** @type {string} */ message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (b.triggerKind === 'app_event') {
        if (!b.trigger) issue('trigger', 'An event-triggered item needs a trigger: ' + TRIGGER_TEXT);
        // It runs as an agent, or as its own fixed steps once approved (core/cowork/mailTriggerRun.mts).
        if (!b.agentId && b.setup?.steps !== true) issue('agentId', 'An event-triggered item runs an agent or its own fixed steps: agentId is required, unless setup.steps is true.');
        if (b.startNow === true) issue('startNow', 'An event-triggered item starts on its event, not on startNow.');
    } else {
        if (!b.nextRunAt) issue('nextRunAt', NEXT_RUN_TEXT);
        if (b.trigger) issue('trigger', "trigger only goes with triggerKind 'app_event'.");
    }
});

// Every field optional: an update names only what it changes.
const BUDGET_TEXT = 'monthlyBudget is an amount in euros from 0 to 100000, or null for no limit.';
const UpdateBody = z.object({
    ...scheduleFields,
    title: scheduleFields.title.optional(),
    prompt: scheduleFields.prompt.optional(),
    isActive: z.boolean({ error: typeError({ invalid: 'isActive is true or false.' }) }).optional(),
    // A quick resume from the list only applies to the owner's own pause.
    resumeFrom: z.literal('owner').optional(),
    monthlyBudget: z.number({ error: typeError({ invalid: BUDGET_TEXT }) }).min(0, BUDGET_TEXT).max(100_000, BUDGET_TEXT).nullable().optional(),
}).strict();

// toggle / run-now act on the schedule as it is.
const NoBody = bodyOf({});

const BRIEF_TEXT = 'A brief is required';
const ComposeBody = z.object({
    brief: worded(BRIEF_TEXT).trim().min(1, BRIEF_TEXT),
    // Validated below, with a fallback rather than a 400 (see the header).
    timezone: worded(TZ_TEXT).nullish(),
}).strict();

// A retry may replace an unused setup, never an assignment that went live elsewhere.
const DeleteQuery = z.object({ onlySetup: z.literal('true').optional() }).strict();
const LIMIT_TEXT = 'limit is a whole number from 1 to 100.';
const OFFSET_TEXT = 'offset is a whole number, 0 or more.';
const RunsQuery = z.object({
    limit: z.coerce.number({ error: typeError({ invalid: LIMIT_TEXT }) }).int(LIMIT_TEXT).min(1, LIMIT_TEXT).max(100, LIMIT_TEXT).optional(),
    offset: z.coerce.number({ error: typeError({ invalid: OFFSET_TEXT }) }).int(OFFSET_TEXT).min(0, OFFSET_TEXT).optional(),
}).strict();

// POST /:id/runs/:runId/review — how the owner handles a run that asked for review
// (usecases/coworkReview.mts): an answer the agent continues with, or closed without a follow-up.
const ACTION_TEXT = "action is 'answer', 'done_myself' or 'not_needed' for a run that asked for review, or 'dismiss' for one that failed.";
const ANSWER_MAX = 4000;
const ANSWER_TEXT = `answer is the text the agent continues with, at most ${ANSWER_MAX} characters.`;
const ReviewBody = z.object({
    action: z.enum(['answer', 'done_myself', 'not_needed', 'dismiss'], { error: () => ACTION_TEXT }),
    answer: worded(ANSWER_TEXT).max(ANSWER_MAX, ANSWER_TEXT).optional(),
}).strict().superRefine((b, ctx) => {
    if (b.action === 'answer' && !(b.answer && b.answer.trim())) {
        ctx.addIssue({ code: 'custom', path: ['answer'], message: 'An answer needs the text the agent should continue with.' });
    }
});

// POST /:id/mail-drafts/try (usecases/coworkMailDraftTry.mts): an example mail to try a mail task with.
const TRY_TEXT = 'subject (at most 300 characters) and body (1 to 20000 characters) are the example mail; from is optional.';
const MailTryBody = z.object({
    from: worded(TRY_TEXT).max(300, TRY_TEXT).optional(),
    subject: worded(TRY_TEXT).max(300, TRY_TEXT),
    body: worded(TRY_TEXT).trim().min(1, TRY_TEXT).max(20_000, TRY_TEXT),
}).strict();

// PUT /:id/plan and POST /:id/plan/approve (usecases/coworkPlan.mts): the automation a plan is made
// from, and the fingerprint of the plan its owner looked at (SHA-256, core/cowork/plan/planPermissions.mts).
const AUTOMATION_ID_TEXT = 'automationId is the id of one of your automations.';
const PlanAttachBody = z.object({ automationId: worded(AUTOMATION_ID_TEXT).trim().min(1, AUTOMATION_ID_TEXT).max(200, AUTOMATION_ID_TEXT) }).strict();
const FINGERPRINT_TEXT = 'fingerprint is the fingerprint of the plan you looked at.';
const PlanApproveBody = z.object({ fingerprint: worded(FINGERPRINT_TEXT).length(64, FINGERPRINT_TEXT) }).strict();
// GET /:id/plan/try/:tryId (usecases/coworkPlanTry.mts): the item and the try-out that was started for it.
const PlanTryParams = z.object({ id: z.string().min(1).max(200), tryId: z.string().min(1).max(200) });
// GET /:id/runs/:runId/trace (usecases/coworkRunTrace.mts): the item and one of its runs.
const RunTraceParams = z.object({ id: z.string().min(1).max(200), runId: z.string().min(1).max(200) });
// PUT /:id/plan/independence (usecases/coworkIndependence.mts): one of the three levels.
const LEVEL_TEXT = 'level is asks_everything, asks_before_sending or on_its_own.';
const IndependenceBody = z.object({ level: z.enum(['asks_everything', 'asks_before_sending', 'on_its_own'], { error: LEVEL_TEXT }) }).strict();
// PUT /:id/plan/trust (usecases/coworkTrust.mts): one step and recipient, trusted or not.
const TRUST_TEXT = 'stepId and recipient are text of at most 300 characters; trusted is true or false.';
const trustText = z.string({ error: TRUST_TEXT }).min(1, { error: TRUST_TEXT }).max(300, { error: TRUST_TEXT });
const TrustBody = z.object({ stepId: trustText, recipient: trustText, trusted: z.boolean({ error: TRUST_TEXT }) }).strict();

module.exports = { CreateBody, UpdateBody, DeleteQuery, NoBody, ComposeBody, SetupModeBody, RunsQuery, ReviewBody, MailTryBody, PlanAttachBody, PlanApproveBody, PlanTryParams, RunTraceParams, IndependenceBody, TrustBody, isKnownTimezone, TRIGGER_TEXT, NEXT_RUN_TEXT };
