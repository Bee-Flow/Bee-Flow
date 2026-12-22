/**
 * The owner's interactive builder may need several tools, edits and checks to
 * make one visual change. The editor sees one saved version or no new draft.
 * Data changes and confirmations retain their own execution and access policy.
 */
import { createRequire } from 'node:module';
import { isObject } from '../../../appStudio/code/codeComponents.mts';
import { hasEditableProject } from '../../../appStudio/code/codeTree.mts';
import { releaseVisualDraft, startVisualDraft, visualDraft, type VisualDraft } from '../../../appStudio/code/visualDraft.mts';
import { codeBuildRefusal } from '../../../appStudio/code/publishGate.mts';
import { clearUnsavedOps } from '../../../appStudio/builderTools/definitionRebase.mts';
import { verifyVisualTests } from '../../../appStudio/builderTools/visualChecks.mts';
import { checkFailed, noteInteraction } from '../../../appStudio/builderTools/interactionChecks.mts';
import { checkPreviews, notePreview, visualChange } from '../../../appStudio/builderTools/visualPreview.mts';
import { draftEvent } from './draftEvent.mts';
import { sayTurnLine, sendTurnLine } from './turnLine.mts';
import { noteTestRun } from './testReport.mts';
import { draftResult } from './buildAnswer.mts';
import { buildFailure, settleCodeChange, sourceKey } from './buildRepair.mts';
import type { BuilderTurn, TurnDraft } from './turnClosing.js';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;
type TurnContext = {
    draftWrap: TurnDraft; iterationBudget?: number;
    send: (event: string, data: Obj) => void; sendError: (code: string, message: string) => void;
    locale?: string | null; proseParts?: string[]; failed?: boolean; compactAnswer?: boolean;
};
type GateContext = { draftWrap: TurnDraft; toolNameSet?: ReadonlySet<string>; beforeCall?: unknown; dataView?: unknown; workMode?: { mode?: string } | null };
type Refusal = 'interrupted' | 'held' | 'conflict' | 'refused' | 'tests' | 'invalid' | 'save' | 'render';

// A fresh app often receives a title, theme and variables before the first
// interactive control. Keep that setup in the same revision as the first page.
function freshCanvas(draft: TurnDraft) {
    const { isFreshDraft } = nodeRequire('../../../appStudio/builderTools/templateTools.js') as typeof import('../../../appStudio/builderTools/templateTools.js');
    return draft.version === 1 && isFreshDraft(draft) && !hasEditableProject(draft.def);
}

function canStage(ctx: GateContext) {
    const d = ctx.draftWrap;
    if (ctx.beforeCall || ctx.dataView || ctx.workMode?.mode === 'discuss' || d.buildRole === 'builder' || d.partSaves) return false;
    return !!d.appId && typeof d.version === 'number' && Number.isSafeInteger(d.version);
}

/** A menu in a conventional Studio app can span multiple tools too. Stage
 * the complete edit without opting the app into managed project features. */
function menuEdit(name: string, args: Obj) {
    if (['app_set_shell', 'app_set_nav_groups', 'app_reorder_screens'].includes(name)) return true;
    if (name === 'app_set_theme') return args?.navStyle !== undefined || args?.preset !== undefined;
    return name === 'app_update_screen' && ['menuLabel', 'icon', 'showInNav', 'description'].some(key => args?.[key] !== undefined);
}

function canStart(ctx: GateContext, name: string, args: Obj, firstChange: boolean) {
    if (!canStage(ctx)) return false;
    const d = ctx.draftWrap;
    if (menuEdit(name, args) || hasEditableProject(d.def) || (name === 'app_code_component' && args?.source !== undefined)) return true;
    // A native first save can itself create a one-screen v1 app. It has already
    // been sent to the editor and cannot be part of a fresh-canvas proposal.
    return (firstChange || name.startsWith('app_code_')) && name !== 'app_apply_template'
        && ctx.toolNameSet?.has('app_code_component') && freshCanvas(d);
}

export function prepareVisualCall(ctx: GateContext, name: string, args: Obj, definitionWrite: boolean, firstChange: boolean) {
    const wrap = ctx.draftWrap;
    let draft = visualDraft(wrap);
    if (!draft && definitionWrite && canStart(ctx, name, args, firstChange)) {
        draft = startVisualDraft(wrap, wrap.def, Number(wrap.version), wrap._todos);
    }
    if (!draft) return null;
    if (definitionWrite && name.startsWith('app_code_')) draft.visual = true;
    if (name === 'app_apply_template') {
        // A template installer owns its own data and definition transaction.
        // On an as-yet empty canvas let it take over the title and theme.
        if (!draft.visual && !draft.tests.size && !draft.errors.size && !draft.probes.size && freshCanvas(wrap)) {
            releaseVisualDraft(wrap);
            return null;
        }
        return { error: 'Finish the proposed design first. Use app_run_tests to check it without changing the saved app.' };
    }
    return null;
}

function changeKey(name: string, args: Obj) {
    const a = isObject(args) ? args : {};
    const action = isObject(a.action) ? a.action.id : undefined;
    return [name, a.path ?? a.nodeId ?? a.actionId ?? action ?? a.id ?? a.screenId ?? a.tableId ?? a.name ?? ''].join(':');
}

function deferredCheck(name: string, r: Obj) {
    return name === 'app_upsert_test' && isObject(r.verification)
        && r.verification.status === 'not_run' && r.verification.deferred === true;
}

function noteTest(turn: BuilderTurn, draft: VisualDraft, name: string, args: Obj, r: Obj) {
    if (name === 'app_run_tests' || name === 'app_upsert_test' || name === 'app_save_test') {
        const key = changeKey(name, args);
        if (r.error) draft.errors.set(key, 'tests');
        else {
            draft.errors.delete(key);
            // Do not block the verifier itself, or erase a prior failure.
            if (draft.tests.size && deferredCheck(name, r)) return true;
            if (turn.testRun?.verdict === 'passed') draft.errors.delete('tests');
            else if (turn.testRun) draft.errors.set('tests', 'tests');
        }
        return true;
    }
    return false;
}

type Tool = { name: string; args: Obj; mutating: boolean; data: boolean };
const captures = new Set(['app_finalize', 'app_upsert_test', 'app_save_test']);

function trackChange(draft: VisualDraft, turn: BuilderTurn, call: Tool, r: Obj) {
    if (turn.heldChange) {
        if (!r.partial || !r.pendingConfirmation || !turn.heldChange.widens) return false;
        // heldCode has isolated an independently usable local action. Only the
        // outbound binding waits for approval. Never save the held binding.
        draft.internalOnly = true;
    }
    // Data tools commit under their own policy. Never relabel a real data
    // change as discarded when a later visual edit fails.
    if (!r.error && !call.data && (call.mutating || captures.has(call.name))) {
        draft.steps.add(turn.steps?.length ?? 0);
    }
    if (tracksProposalError(call, turn) && checkFailed(r)) draft.attempts.add(turn.steps?.length ?? 0);
    return true;
}

function tracksProposalError(call: Tool, turn: BuilderTurn) {
    return !call.data && !turn.heldChange && call.name.startsWith('app_code_')
        && (call.mutating || call.name === 'app_code_render');
}

/** A corrected proposal for the same item supersedes a refusal. A later
 * unrelated success must never turn a partial result into a successful turn. */
export function noteVisualCall(turn: BuilderTurn, wrap: TurnDraft, call: Tool, result: unknown) {
    const draft = visualDraft(wrap);
    const r = isObject(result) ? result : {};
    if (!draft || !trackChange(draft, turn, call, r)) return;
    const { mutating, name, args } = call;
    if (mutating) {
        turn.lastFinalized = false;
        wrap.finalized = false;
    }
    if (name === 'app_code_render') {
        notePreview(draft, wrap.def, args, r);
        noteInteraction(draft, args, r, wrap.def);
        return;
    }
    if (noteTest(turn, draft, name, args, r)) return;
    if (!mutating && name !== 'app_finalize') return;
    const key = sourceKey(wrap, name, args, r) ?? changeKey(name, args);
    if (r.error) draft.errors.set(key, name === 'app_finalize' ? 'invalid' : r.reason === 'structure' ? 'structure' : 'refused');
    else if (name.startsWith('app_code_')) settleCodeChange(draft, key, r, wrap.def);
    else draft.errors.delete(key);
}

export function stopVisualTurn(wrap: TurnDraft, turn: BuilderTurn, name: string) {
    const draft = visualDraft(wrap);
    if (!draft || draft.stopped) return;
    // Keep the repeat limit intact. Capture the reason before stopping
    // invalidates access to this turn's proposed files.
    if (['app_code_component', 'app_code_edit', 'app_code_write'].includes(name)) turn.buildFailure = buildFailure(wrap);
    draft.stopped = true;
}

/** Never leave a failed proposal as the input of an autosave or continuation. */
export function discardVisualTurn(turn: BuilderTurn, wrap: TurnDraft): boolean {
    const draft = visualDraft(wrap);
    if (!draft) return false;
    releaseVisualDraft(wrap);
    wrap.def = draft.original;
    wrap.version = draft.version;
    wrap._todos = Array.isArray(draft.todos) ? draft.todos : undefined;
    wrap.finalized = false;
    delete wrap._addedBatches;
    delete wrap._lastAddedScreenId;
    delete wrap._lastTouchedScreenId;
    delete wrap._lastRejected;
    clearUnsavedOps(wrap);
    turn.lastFinalized = false;
    turn.lastValidation = null;
    turn.builtThisTurn = false;
    return true;
}

function pendingChecks(draft: VisualDraft) {
    if (draft.probes.size || Array.from(draft.errors.values()).includes('tests')) return 'tests';
    return draft.errors.size ? 'refused' : undefined;
}

function incomplete(turn: BuilderTurn, ctx: TurnContext, draft: VisualDraft): Refusal | undefined {
    if (turn.clientGone || ctx.failed || turn.persistBroken) return 'interrupted';
    if (turn.reviewQuestions || (turn.heldChange && !draft.internalOnly) || turn.proposedPlan) return 'held';
    if (draft.stopped) return turn.buildFailure ? 'refused' : 'interrupted';
    const pending = pendingChecks(draft);
    if (pending) return pending;
    if (!turn.lastFinalized && !turn.modelEndedTurn && !draft.internalOnly) return 'interrupted';
    if (ctx.draftWrap.version !== draft.version) return 'conflict';
}

type ProposalCheck = { checked?: Map<string, number>; changed?: Set<string>; unavailable?: boolean; issue?: Refusal };

function needsTestCheck(draft: VisualDraft) {
    return draft.tests.size || draft.checked.size || draft.repairIds?.size;
}

async function checkProposal(turn: BuilderTurn, wrap: TurnDraft, draft: VisualDraft, verifySource: boolean): Promise<ProposalCheck> {
    if (!verifySource && !needsTestCheck(draft)) return {};
    const problem = await codeBuildRefusal({ appId: String(wrap.appId), ownerId: wrap.userId,
        orgId: wrap.orgId, def: wrap.def, dataModel: wrap.dataModel ?? null });
    if (problem) return { issue: 'invalid' };
    const run = await verifyVisualTests(wrap, draft);
    if (run.result) noteTestRun(turn, 'app_run_tests', run.result);
    if (!run.revisions) return { issue: run.conflict ? 'conflict' : 'tests' };
    // Some checks ran when the assistant wrote them, the rest at the
    // save gate. All are now proven against this exact candidate.
    if (run.passedCount) {
        turn.testRun = {
            verdict: 'passed', summary: { passed: run.passedCount, total: run.passedCount }, failures: [],
            mutationsBefore: turn.mutatingToolCalls, scope: run.passedCount === 1 && run.components?.size ? 'component' : 'full',
        };
    }
    const preview = await checkPreviews(wrap, draft, run.components);
    if (preview.failed) return { issue: 'render' };
    return { checked: run.revisions, unavailable: preview.unavailable, changed: preview.changed };
}

async function commitProposal(turn: BuilderTurn, ctx: TurnContext, draft: VisualDraft): Promise<Refusal | undefined> {
    const wrap = ctx.draftWrap;
    const { applyFinalize, persistDraft } = nodeRequire('../../../appStudio/builderTools/persistence.js') as typeof import('../../../appStudio/builderTools/persistence.js');
    const finalized = await applyFinalize(wrap);
    if ('error' in finalized) {
        if ('validation' in finalized && finalized.validation) ctx.send('validation_errors', finalized.validation);
        return 'invalid';
    }
    const verifySource = visualChange(draft, wrap.def);
    const { issue, checked, unavailable, changed } = await checkProposal(turn, wrap, draft, verifySource);
    if (issue) return issue;
    const proposal = {
        modelVersion: wrap.dataModelVersion ?? 0, cancelled: () => turn.clientGone || !!ctx.failed,
        verifySource, tests: [...draft.tests.values()], checked,
    };
    const saved = await persistDraft(wrap, { proposal });
    if (!saved.ok) return saved.stopped ? 'conflict' : 'save';
    turn.draftResult = draftResult(draft.original, wrap.def, changed);
    settleActivity(turn, ctx, draft.attempts);
    releaseVisualDraft(wrap);
    turn.lastFinalized = !turn.heldChange;
    turn.lastValidation = null;
    ctx.send('draft', await draftEvent(wrap));
    if (unavailable) await sendTurnLine(ctx.send, ctx.proseParts, ctx.locale, { key: 'studio_visual_turn.unavailable' });
}

/** Update both the saved transcript and the open editor. The original error
 * stays on a retried attempt for diagnostics. Never present it as a new edit. */
function settleActivity(turn: BuilderTurn, ctx: TurnContext, indices: Set<number>, reason?: string, clearReply = false) {
    const edits: { index: number; name: string }[] = [];
    for (const index of indices) {
        const step = turn.steps?.[index];
        if (!step) continue;
        if (reason) {
            step.ok = false;
            step.discarded = true;
            step.errorSaid = true;
            step.error = reason;
            delete step.arguments;
            delete step.added;
        } else if (!step.ok) step.corrected = true;
        else continue;
        edits.push({ index, name: step.name });
    }
    if ((edits.length || clearReply) && !turn.clientGone && !ctx.failed) ctx.send('proposal_status', { edits, reason, clearReply });
}

function rejectedNativeCall(draft: VisualDraft, wrap: TurnDraft) {
    if (draft.visual || draft.steps.size || draft.probes.size || draft.tests.size || draft.checked.size) return false;
    return draft.errors.size > 0 && [...draft.errors.values()].every(issue => issue === 'refused') && freshCanvas(wrap);
}

export async function finishVisualTurn(turn: BuilderTurn, ctx: TurnContext): Promise<boolean> {
    const draft = visualDraft(ctx.draftWrap);
    if (!draft) return false;
    // A rejected native call on an untouched canvas has its own tool error.
    // There is no proposal to save or to report as a failed project.
    if (rejectedNativeCall(draft, ctx.draftWrap)) return discardVisualTurn(turn, ctx.draftWrap);
    const issue = incomplete(turn, ctx, draft) ?? await commitProposal(turn, ctx, draft);
    if (turn.testRun && (draft.tests.size || draft.checked.size)) {
        turn.testRun.proposal = issue ? 'discarded' : 'saved';
    }
    if (!issue) return true;
    await rejectProposal(turn, ctx, draft, issue);
    return true;
}

function failedInteraction(failed: import('../../../appStudio/code/visualDraft.mts').FailedProbe) {
    const key = failed.waiting
        ? (failed.mobile ? 'studio_visual_turn.interaction_wait_mobile' : 'studio_visual_turn.interaction_wait')
        : (failed.mobile ? 'studio_visual_turn.interaction_step_mobile' : 'studio_visual_turn.interaction_step');
    return { key, vars: { step: failed.step } };
}

function rejectionLine(turn: BuilderTurn, ctx: TurnContext, draft: VisualDraft, issue: Refusal) {
    if (issue === 'tests') {
        const failed = [...draft.probes.values()].find(probe => probe.step > 0);
        if (failed) return failedInteraction(failed);
        if (turn.testRun?.summary.failed) return { key: 'studio_visual_turn.failed_check' };
        if (turn.testRun?.summary.infra || turn.testRun?.summary.notRun) return { key: 'studio_visual_turn.incomplete_check' };
    }
    if (issue === 'interrupted' && !draft.stopped && !turn.persistBroken && ctx.iterationBudget && turn.iter >= ctx.iterationBudget) {
        return { key: 'studio_visual_turn.turn_limit' };
    }
    return { key: 'studio_visual_turn.' + issue };
}

async function rejectProposal(turn: BuilderTurn, ctx: TurnContext, draft: VisualDraft, issue: Refusal) {
    if (issue === 'refused') turn.buildFailure ??= buildFailure(ctx.draftWrap);
    discardVisualTurn(turn, ctx.draftWrap);
    if (issue === 'conflict') turn.persistBroken = true;
    const message = await sayTurnLine(ctx.locale, rejectionLine(turn, ctx, draft, issue));
    // Only the legacy stream sends unverified model text. The compact
    // stream contains server notices only, such as a skipped attachment.
    const clearReply = !ctx.compactAnswer && !turn.clientGone && !ctx.failed && issue !== 'held';
    settleActivity(turn, ctx, draft.steps, message, clearReply);
    if (clearReply && ctx.proseParts) ctx.proseParts.length = 0;
    ctx.proseParts?.push(message);
    if (turn.clientGone || ctx.failed) return;
    // Only failed checks qualify. A conflict, approval or interrupted run has its own recovery.
    if (['tests', 'render', 'invalid', 'refused'].includes(issue)) turn.canCorrect = true;
    if (issue === 'held') ctx.send('message', { content: message });
    else ctx.sendError(issue === 'conflict' ? 'save_conflict' : 'validation_failed', message);
}
