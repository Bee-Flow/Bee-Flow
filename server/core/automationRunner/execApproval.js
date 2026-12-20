// @typecheck
/**
 * Approval + form-page pause steps (extracted verbatim from engine.js): the
 * two run-pause sentinels (ApprovalRequiredError, FormInputRequiredError),
 * their renderers, and the isRunPause predicate every dispatcher checks.
 */

const { interpolateTemplate, walkList } = require('../automationModel/bind');
const log = require('../../telemetry/log');
const { evaluate } = require('./expr');
const { desugarApprovalStages } = require('../automationModel/approvalStages');
// The form-config renderer is automation/'s, reached through ./featurePorts.js.
const { runnerPort } = require('./featurePorts');
const { resolveApprovalTtlMs } = require('./shared');
const { pageAnswersFor, approvalDecisionFor } = require('./testHarness');
const {
    FORM_WAIT_DEFAULT_MS, FORM_WAIT_MIN_MS, FORM_WAIT_MAX_MS, FORM_WAIT_AFTER_DECISION_DEFAULT_MS,
    resolveFormWaitMs, formWaitAfterDecisionMs, continuesFromApproval,
} = require('./formWait.mts');
// What a non-production pause does (pauses real / harness / synthesise), the
// licence gate and the dry-run preview: ./dryPause.mts.
const {
    pauseHandlingOf, pauseExpiresAt, approvalPreview, stepLabel, assertApprovalsLicensed, attachmentPreview,
    harnessApproval, synthesisedApproval, synthesisedPage, noteWarnings,
} = require('./dryPause.mts');

/**
 * Evaluate an authored condition against the run state. A condition that
 * cannot be evaluated FAILS OPEN (counts as met): a broken expression must
 * never silently drop an approver or hide a page the visitor has to answer.
 * Shared by approval-stage `when` and the form page `when`.
 */
function conditionMet(expr, safeState) {
    try {
        return !!evaluate(expr, safeState);
    } catch (e) {
        log.warn('form/approval condition failed; treated as met', { error: /** @type {Error} */ (e).message });
        return true;
    }
}

// ── Approval step ───────────────────────────────────────
//
// Pauses the run by throwing a sentinel that executeAutomation catches.
// The caller persists the awaiting state + a single-use approval token,
// then finalises the run row in 'awaiting_approval'. A subsequent
// POST /runs/:runId/approve-step starts a fresh executeAutomation that
// uses resumeFromStep to skip everything up to and including the
// approval step.

class ApprovalRequiredError extends Error {
    constructor(stepId, prompt, expiresAt = null, extras = {}) {
        super(`Approval required at step ${stepId}`);
        this.name = 'ApprovalRequiredError';
        this.stepId = stepId;
        this.prompt = prompt;
        // ISO deadline after which the reaper expires this paused run (§WS2.2),
        // or null when approval expiry is disabled.
        this.expiresAt = expiresAt;
        // Everything below is RENDERED AT PAUSE TIME and snapshotted onto the
        // approval row by the finalize path. The run state the templates
        // referenced is unrecoverable later (the same reason a paused form
        // page snapshots its rendered config), so this sentinel is the one
        // moment the material can be captured.
        this.detailsMd = extras.detailsMd ?? null;         // rendered markdown, or null
        this.fields = extras.fields ?? null;               // rendered field declaration, or null
        this.attachmentFileIds = extras.attachmentFileIds ?? []; // resolved generated-file ids
        this.assignee = extras.assignee ?? null;           // { userId } | { groupId } | null
        // Reminder + escalation clocks, in hours from the pause — turned into
        // timestamps (and the target org-checked) by createApprovalOnPause.
        this.remindAfterHours = extras.remindAfterHours ?? null;
        this.escalateTo = extras.escalateTo ?? null;       // { userId } | { groupId } | null
        this.escalateAfterHours = extras.escalateAfterHours ?? null;
        // Panel: seats, the decision rule, and the optional final sign-off.
        this.approvers = extras.approvers ?? null;         // [ {userId}|{groupId}, … ] | null
        this.rule = extras.rule ?? null;                   // 'all' | 'first' | 'quorum' | null
        this.quorum = extras.quorum ?? null;
        this.finalApprover = extras.finalApprover ?? null; // { userId } | { groupId } | null
        // A dry run that pauses for real: what a live run would ask, and of
        // whom (counts only, dryPause.mts approvalPreview); kept on the paused
        // step row. Null outside a dry run.
        /** @type {import('./dryPause.mts').ApprovalPreview | null} */
        this.preview = null;
    }
}

/**
 * The question the approver reads, rendered against the paused run.
 *
 * Interpolated for the same reason a notification body is: this string is the
 * ONLY thing a human sees before deciding, so "Send the {{steps.t.output.total}}
 * invoice?" has to name the amount. Un-rendered it asks someone to approve a
 * pair of braces — templates.js already ships an approval whose prompt carries
 * bindings, so the raw-braces version was reaching real approvers.
 *
 * Secrets are stripped first (`{ ...runState, secrets: {} }` — the same
 * allowSecrets:false idiom renderFormPage uses), because this text is read by a
 * person and leaves the platform in the approval email.
 */
function renderApprovalPrompt(step, runState) {
    if (typeof step.prompt === 'string' && step.prompt.trim()) {
        const safeState = { ...runState, secrets: {} };
        return interpolateTemplate(step.prompt, safeState);
    }
    // `title` is the legacy field: still read so imported and pre-editor
    // definitions keep working, never written by the builder.
    return step.title || 'Approval requested';
}

/**
 * The rich half of the approval: everything BEYOND the one-line question,
 * rendered against the paused run with the renderFormPage idiom (secrets
 * stripped, listAsMarkdown so interpolated arrays read as bullets — this text
 * is read by a person deciding something).
 *
 *   details     — a markdown template; rendered and length-capped.
 *   fields      — extra questions for the approver, in the form-contract
 *                 vocabulary; labels/help are interpolated, option VALUES stay
 *                 raw (they are the closed vocabulary coerceSubmission checks
 *                 the decision against).
 *   attachments — bindings that resolve to generated-file ids; resolved here,
 *                 verified and enriched (filename/size) by the finalize path,
 *                 which is where the run's file ledger is in reach.
 */
function renderApprovalExtras(step, runState) {
    const a = (step && step.approval) || {};
    const safeState = { ...runState, secrets: {} };
    const interpolate = (s) => interpolateTemplate(s, safeState, { listAsMarkdown: true });
    const { renderFormConfig, maxRenderedDescriptionLen } = runnerPort('forms');

    const detailsMd = (typeof a.details === 'string' && a.details.trim())
        ? interpolate(a.details).slice(0, maxRenderedDescriptionLen())
        : null;

    let fields = null;
    if (Array.isArray(a.fields) && a.fields.length) {
        fields = renderFormConfig({ fields: a.fields }, { interpolate }).fields || null;
        if (fields && !fields.length) fields = null;
    }

    const attachmentFileIds = [];
    if (Array.isArray(a.attachments)) {
        for (const att of a.attachments) {
            const raw = att && typeof att.binding === 'string' ? interpolate(att.binding).trim() : '';
            if (raw) attachmentFileIds.push({ fileId: raw, label: typeof att?.label === 'string' ? att.label : null });
        }
    }

    const oneOf = (v) => (v && typeof v === 'object')
        ? (typeof v.userId === 'string' && v.userId
            ? { userId: v.userId }
            : (typeof v.groupId === 'string' && v.groupId ? { groupId: v.groupId } : null))
        : null;
    const assignee = oneOf(a.assignee);

    // Panel: seats + rule + optional final sign-off. Carried raw — the
    // lifecycle validates each seat's org membership when the row is created.
    const approvers = Array.isArray(a.approvers)
        ? a.approvers.map(oneOf).filter(Boolean).slice(0, 10)
        : null;
    const rule = ['all', 'first', 'quorum'].includes(a.rule) ? a.rule : null;
    const quorum = Number.isFinite(Number(a.quorum)) ? Math.round(Number(a.quorum)) : null;
    const finalApprover = oneOf(a.finalApprover);

    // The stage chain, resolved HERE — once, against the paused run.
    //
    // Stage names and descriptions are interpolated like the prompt (an
    // approver reading "Finance sign-off for {{steps.x.output.supplier}}"
    // must see the supplier), and each stage's `when` is evaluated against
    // the run state with the same expression engine a condition step uses.
    // Resolving conditions at request time rather than at hand-over time is
    // deliberate: the chain an approver is shown is the chain that will run,
    // and a value that changes mid-approval cannot silently re-route a
    // request someone is already looking at. A stage whose condition is false
    // is kept and marked skipped — "why did this never reach finance?" is an
    // audit question, and a stage that vanished cannot answer it.
    //
    // This also subsumes the legacy shapes: a panel becomes a one-stage
    // chain, a panel with a final approver a two-stage one, under the very
    // keys ('panel', 'final') the panel release already filed its votes
    // under. The five panel fields above stay populated as legacy mirrors.
    const stages = desugarApprovalStages(a, {
        interpolate,
        evaluateWhen: (expr) => conditionMet(expr, safeState),
    });

    // Reminder + escalation clocks (hours from the pause). Carried raw here;
    // approvalLifecycle turns them into timestamps and validates the
    // escalation target's org membership when the row is created.
    const clampHours = (v) => (Number.isFinite(Number(v)) && Number(v) >= 1 ? Math.min(Math.round(Number(v)), 720) : null);
    const remindAfterHours = clampHours(a.remindAfterHours);
    const escalateTo = oneOf(a.escalateTo);
    const escalateAfterHours = escalateTo ? clampHours(a.escalateAfterHours) : null;

    return {
        detailsMd, fields, attachmentFileIds, assignee,
        remindAfterHours,
        escalateTo: escalateAfterHours ? escalateTo : null,
        escalateAfterHours,
        approvers: approvers && approvers.length ? approvers : null,
        rule: approvers && approvers.length ? (rule || 'all') : null,
        quorum,
        finalApprover,
        stages,
    };
}

async function execApproval(step, ctx, runState, mode) {
    // Runtime backstop (validation also rejects this at save time): the
    // approve/resume flow replays the PARENT graph from the paused step id —
    // a pause inside a layer's sub-graph has no resumable address.
    if (ctx.layerStack?.length) {
        throw new Error('Approval steps are not supported inside layers');
    }
    await assertApprovalsLicensed(ctx, mode);
    const prompt = renderApprovalPrompt(step, runState);
    const extras = renderApprovalExtras(step, runState);
    const handling = pauseHandlingOf(ctx, mode);
    // Every dry-run flavour previews what a live run would ask, and of whom.
    const preview = mode === 'dry_run'
        ? await approvalPreview({ label: stepLabel(step), prompt, extras, attachments: attachmentPreview(step, runState), orgId: ctx.orgId })
        : null;
    if (preview) noteWarnings(runState, preview.warnings);
    if (handling === 'real') {
        // The deadline (§WS2.2) is computed here from the step config (a test
        // or dry pause waits at most the profile's pauseTtlMs); the finalize
        // path persists it, creates the durable approval row from the extras
        // on this sentinel, and sends the notification with the live link.
        const expiresAt = pauseExpiresAt(resolveApprovalTtlMs(step), ctx.profile);
        const pause = new ApprovalRequiredError(step.id, prompt, expiresAt, extras);
        if (preview) pause.preview = preview;
        throw pause;
    }
    const saved = handling === 'harness' ? approvalDecisionFor(ctx, step.id) : null;
    if (saved) return harnessApproval(step, ctx, extras, saved, preview);
    return synthesisedApproval(step, runState, extras, preview, handling === 'harness');
}

// ── Form page step ──────────────────────────────────────
//
// The mid-workflow half of the form trigger: a second (third, …) page shown
// on the SAME /f/<token> URL the visitor is already on.
//
//   mode 'input'  — pause the run and wait for the visitor's answers. Same
//                   sentinel-throw mechanism as approval; the answers come
//                   back as the step's synthetic output via resumeFromStep,
//                   so downstream binds steps.<id>.output.<fieldName>.
//   mode 'ending' — the closing page (typically a summary of what ran). It
//                   does NOT pause: it records the page it wants shown and
//                   lets the run finish, so work after it still happens.
//
// The page's text is TEMPLATED against the paused run — that is what makes
// "show a summary of the execution" possible without a second contract.

// How long a paused page waits (and a page due right after an approval waits
// longer): ./formWait.mts.

class FormInputRequiredError extends Error {
    constructor(stepId, form, expiresAt = null) {
        super(`Form input required at step ${stepId}`);
        this.name = 'FormInputRequiredError';
        this.stepId = stepId;
        // The fully rendered, visitor-safe page config. It is persisted on the
        // awaiting step row and served verbatim by the public poll endpoint —
        // re-deriving it later is impossible, because by then the run state
        // that the templates referenced is only in the step-output history.
        this.form = form;
        this.expiresAt = expiresAt;
    }
}

/**
 * True for either sentinel that PAUSES a run rather than failing it.
 *
 * Both must bypass on_error routing, per-item loop retry and parallel's
 * allSettled flattening — an error branch that "handled" a pause would walk
 * straight past a human who is still waiting. Keep every call site using this
 * predicate so a third pause kind can never be half-wired.
 */
function isRunPause(e) {
    return e instanceof ApprovalRequiredError || e instanceof FormInputRequiredError || e instanceof require('./durableWait.mts').DurableWaitRequired;
}

/**
 * Render a form_page's declaration against the run.
 *
 * Secrets are stripped from the state FIRST — `{ ...runState, secrets: {} }` is
 * the same allowSecrets:false idiom resolveValue uses for notification bodies.
 * This config is served to an ANONYMOUS visitor, so `{{secrets.x}}` must render
 * blank, never the value.
 *
 * `listAsMarkdown` because a form page's text is the one place interpolation
 * output is READ BY A PERSON, and is rendered as markdown. A step that produced
 * a list of findings would drop `["Productaanbod van RVS platen…","Algemene
 * bedrijfspresentatie…"]` — brackets, quotes and all — into the middle of a
 * sentence the customer was asked to act on. As bullets it is the same data,
 * legible. Nowhere else gets this: JSON is the right rendering for a prompt,
 * a URL or a header.
 */
function renderFormPage(step, runState, { baseTheme = null, baseStyle = null } = {}) {
    const { renderFormConfig } = runnerPort('forms');
    const safeState = { ...runState, secrets: {} };
    return renderFormConfig(step.form, {
        interpolate: (s) => interpolateTemplate(s, safeState, { listAsMarkdown: true }),
        baseTheme,
        baseStyle,
        // Dynamic options / per-item questions read a run value. Same
        // secret-free state as the interpolation, so `secrets.*` resolves to
        // nothing.
        resolveList: (ref) => walkList(ref, safeState),
    });
}

/**
 * A dry run that answers this page from saved answers (a form scenario, a
 * golden replay): the values a real submission of them would carry, flagged
 * `_fromScenario`. A question that does not pass fails the step, naming the
 * question LABELS only (the message reaches run history and MCP, so never an
 * answer).
 */
function scenarioPageOutput(step, rendered, saved) {
    const { values, invalidLabels } = runnerPort('forms').scenarioPageValues(rendered, saved);
    if (invalidLabels.length) {
        throw Object.assign(
            new Error(`The saved answers no longer fit the form page "${step.title || step.id}": check ${invalidLabels.join(', ')}.`),
            { errorClass: 'scenario_answers_invalid' },
        );
    }
    return { ...values, _dryRun: true, _fromScenario: true };
}

async function execFormPage(step, ctx, runState, mode) {
    // Runtime backstop (validate.js rejects this at save time too): resume
    // replays the PARENT graph by step id, so a pause inside a layer's
    // sub-graph has no resumable address — same reason as approval.
    if (ctx.layerStack?.length) {
        throw new Error('Form steps are not supported inside layers');
    }

    // The page condition. Evaluated in live AND dry_run, so a preview takes the
    // same path a real run would. A false condition skips the page: no pause,
    // no page shown. Secrets are stripped like everywhere a page reads state.
    const safeState = { ...runState, secrets: {} };
    const hasWhen = typeof step.when === 'string' && step.when.trim();
    if (hasWhen && !conditionMet(step.when, safeState)) {
        if (step.mode === 'ending') {
            // No `form` key: automation/formResult.js endingFrom ignores the row.
            return { output: { shown: false, mode: 'ending', skipped: true } };
        }
        return { output: { ...runnerPort('forms').emptyFormValues(step.form), _skipped: true } };
    }

    // The page inherits the entered trigger's theme and style (runContext.js).
    const base = { baseTheme: ctx.formBaseTheme || null, baseStyle: ctx.formBaseStyle || null };

    if (step.mode === 'ending') {
        // Nothing to wait for. The public poll endpoint picks this row up once
        // the run goes terminal and shows it instead of the generic thank-you.
        return { output: { shown: true, mode: 'ending', form: renderFormPage(step, runState, base) } };
    }

    const handling = pauseHandlingOf(ctx, mode);
    if (handling !== 'real') {
        const saved = handling === 'harness' ? pageAnswersFor(ctx, step.id) : null;
        if (saved) return { output: scenarioPageOutput(step, renderFormPage(step, runState, base), saved) };
        return synthesisedPage(step, runState, handling === 'harness');
    }

    // The rendered page carries the resolved options and expanded groups. It is
    // persisted on the awaiting step row: after a restart it is the vocabulary
    // the submit route coerces against. A test or dry pause waits at most the
    // profile's pauseTtlMs.
    const rendered = renderFormPage(step, runState, base);
    const waitMs = resolveFormWaitMs(step, { afterDecision: continuesFromApproval(ctx) });
    throw new FormInputRequiredError(step.id, rendered, pauseExpiresAt(waitMs, ctx.profile));
}

module.exports = {
    ApprovalRequiredError, renderApprovalPrompt, renderApprovalExtras, execApproval,
    FORM_WAIT_DEFAULT_MS, FORM_WAIT_MIN_MS, FORM_WAIT_MAX_MS, FORM_WAIT_AFTER_DECISION_DEFAULT_MS,
    resolveFormWaitMs, formWaitAfterDecisionMs, FormInputRequiredError, isRunPause, execFormPage, conditionMet,
};

/**
 * @typedef {import('../automationModel/bind').BindRunState} RunState
 * @typedef {{ userId?: string }|{ groupId?: string }} Seat
 * @typedef {{ id?: string, type?: string, title?: string, prompt?: string, when?: string, mode?: string,
 *   waitSeconds?: number|string, form?: object, approval?: Record<string, any> }} PauseStep  an approval or
 *   form_page step as the definition stores it (parsed JSON)
 * @typedef {{ userId?: string, orgId?: string, session?: object, layerStack?: unknown[], formBaseTheme?: object|null, formBaseStyle?: Record<string, unknown>|null,
 *   testHarness?: NonNullable<Parameters<typeof pageAnswersFor>[0]>['testHarness'],
 *   profile?: import('../automationModel/runProfile.mts').RunProfile | null, resumedFromStepId?: string | null,
 *   definition?: { edges?: Array<{ from?: string, label?: string, caseName?: string }>, steps?: Array<{ id?: string, type?: string } | null> } }} PauseCtx
 */
