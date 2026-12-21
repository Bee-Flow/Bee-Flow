// @typecheck strict
/**
 * approvalHooks — the on_decided record-write hook.
 *
 * An app-sourced approval carries a SNAPSHOTTED hook config: which app-table
 * row flips, and what each outcome writes. Executed here, synchronously in
 * whatever flipped the row to final (decide / withdraw / reaper expiry) —
 * NEVER before the decision commits, and a hook failure NEVER rolls the
 * decision back: at-least-once-decided, best-effort-hook. Failures are
 * appended to the approval's audit trail and belled to the owner, so a
 * renamed column is a visible bug, not a silently stale status.
 *
 * Protected rows require the deciding person's role and a current reviewed version.
 * The write goes through actionExecutor.writeRecord, the one
 * choke point every app write takes (RLS, quota, data-version bump), so the
 * app's viewers see the flip on their next refetch with zero push machinery.
 *
 * Templates: a `set` value that is exactly "{{path}}" resolves to the RAW
 * value at that path (booleans/numbers keep their type); any other string
 * interpolates each {{path}} as text. Paths read the decided row:
 *   decision reason prompt approvalId decidedBy decidedByName decidedAt
 *   requestedBy answers.<question> context.<key>
 * Non-string literals pass through unchanged.
 *
 * The scope is this hook's own, but a path into it is read with the one path
 * grammar (shared/expr/path.mjs): `answers["Cost center"]`, `answers.po-number`
 * and `answers.lines[0].sku` work, own fields only (never the prototype
 * chain), and a placeholder that is not a path stays as written.
 */

const automationStore = require('../stores/automationStore');
const log = require('../telemetry/log');
const { scanTemplate, parsePath, walkTokens } = require('./expr');
const { bestEffort } = require('../utils/bestEffort');

/**
 * @typedef HookApproval  the parts of an approval row the on_decided hook reads
 * @property {string} id
 * @property {string} [status]
 * @property {string|null} [ownerId]
 * @property {string|null} [studioAppId]
 * @property {import('./approvalRulebook').OnDecidedHook|null} [onDecided]
 * @property {string|null} [decisionReason]
 * @property {string|null} [prompt]
 * @property {string|null} [decidedBy]
 * @property {string|null} [decidedByName]
 * @property {string|Date|null} [decidedAt]
 * @property {string|null} [requestedBy]
 * @property {Record<string, unknown>|null} [answers]
 * @property {Record<string, unknown>|null} [context]
 * @property {boolean} [isTest]  a test or dry run's approval (the sandbox seat)
 */

/** @param {HookApproval} approval */
function hookScope(approval) {
    return {
        decision: approval.status,
        reason: approval.decisionReason ?? null,
        prompt: approval.prompt ?? null,
        approvalId: approval.id,
        decidedBy: approval.decidedBy ?? null,
        decidedByName: approval.decidedByName ?? null,
        decidedAt: approval.decidedAt ?? null,
        requestedBy: approval.requestedBy ?? null,
        answers: approval.answers || {},
        context: approval.context || {},
    };
}

/**
 * @param {unknown} value
 * @param {ReturnType<typeof hookScope>} scope
 */
function resolveTemplate(value, scope) {
    if (typeof value !== 'string') return value;           // literal number/bool/null
    const parts = scanTemplate(value);
    /** @param {{ type: string, inner?: string }} p */
    const tokensOf = (p) => (p.type === 'ref' ? parsePath(p.inner) : null);
    if (parts.length === 1 && tokensOf(parts[0])) {
        const v = walkTokens(tokensOf(parts[0]), scope);
        return v === undefined ? null : v;
    }
    return parts.map((p) => {
        if (p.type === 'text') return p.value;
        const tokens = tokensOf(p);
        if (!tokens) return p.raw;
        const v = walkTokens(tokens, scope);
        return v === null || v === undefined ? '' : String(v);
    }).join('');
}

// Required by a variable path: agent-hub's typecheck follows literal requires and cannot read a .mts module.
const APPROVAL_WAITS = '../appStudio/approvalWaits.mts';

/**
 * Run the hook for a row that just reached a final status. Never throws.
 * Returns { ran, error? } for callers that surface it (tests, the decide
 * response's audit trail).
 *
 * After the record write, an App Studio run that waits for this decision
 * (an await_approval step) goes on with it: every final transition of an
 * approval passes through here, so this is the one place that continues it.
 *
 * @param {HookApproval} approval
 */
async function runOnDecidedHook(approval) {
    const out = await runRecordHook(approval);
    await require(APPROVAL_WAITS).continueWaitingRuns(approval, {}, out.ran);
    return out;
}

/**
 * The record write of the hook itself.
 *
 * @param {HookApproval} approval
 */
async function runRecordHook(approval) {
    // A test approval (a dry run's above all) is a rehearsal: the decision
    // writes no app record. Run-sourced rows carry no hook today; this keeps
    // it that way should one ever be snapshotted onto a test row.
    if (approval?.isTest === true) return { ran: false };
    const hook = approval?.onDecided;
    if (!hook || !approval.studioAppId || approval.status === 'pending') return { ran: false };
    const set = hook.set && typeof hook.set === 'object' ? hook.set[String(approval.status)] : null;
    if (!set || typeof set !== 'object' || !Object.keys(set).length) return { ran: false };

    try {
        const studioAppStore = require('../stores/studioAppStore');
        const app = await studioAppStore.getStudioApp(approval.studioAppId);
        if (!app) throw new Error('the app no longer exists');
        const studioAppDataStore = require('../stores/studioAppDataStore');
        const meta = await studioAppDataStore.getDataModel(app.id, app.userId);
        const model = meta?.model || null;
        const actionExecutor = require('../appStudio/actionExecutor');
        const table = actionExecutor._findTable(model, hook.tableId);
        if (!table) throw new Error(`table "${hook.tableId}" no longer exists`);
        const recordId = typeof hook.recordId === 'string' && hook.recordId ? hook.recordId : null;
        if (!recordId) throw new Error('the hook has no record to update');

        const scope = hookScope(approval);
        /** @type {Record<string, unknown>} */
        const values = {};
        for (const [col, tmpl] of Object.entries(set)) values[col] = resolveTemplate(tmpl, scope);

        const res = await actionExecutor.writeRecord(app, model, table, values, {
            ...await actionExecutor.decisionWrite({ app, model, table, hook, decidedBy: approval.decidedBy }),
            recordId,
        });
        if (!res || res.updated === false) throw new Error(hook.reviewedUpdatedAt
            ? 'The record changed or is no longer available. Ask for approval again.' : 'the record no longer exists');

        await automationStore.appendApprovalAudit({
            approvalId: approval.id, decidedBy: null,
            decision: 'hook_ran',
            comment: `Updated ${table.key || hook.tableId} · ${recordId}`,
            source: 'hook',
        }).catch((e) => bestEffort('automation/approvalHooks:runOnDecidedHook', e));
        return { ran: true };
    } catch (e) {
        log.warn(`[ApprovalHooks] on_decided failed for ${approval.id}: ${/** @type {Error} */ (e).message}`);
        await automationStore.appendApprovalAudit({
            approvalId: approval.id, decidedBy: null,
            decision: 'hook_failed', comment: /** @type {Error} */ (e).message, source: 'hook',
        }).catch((e) => bestEffort('automation/approvalHooks:runOnDecidedHook#2', e));
        // The decision stands; the OWNER hears their app did not react.
        try {
            const notificationStore = require('../stores/notificationStore');
            await notificationStore.createNotification({
                userId: /** @type {string} */ (approval.ownerId), // an app's approval names its owner
                category: 'urgent',
                title: `⚠️ App update failed after a decision`,
                message: `The decision on "${approval.prompt || 'an approval'}" was recorded, but the app's record could not be updated: ${/** @type {Error} */ (e).message}`,
                link: require('../utils/appPaths').approvalPath(approval.id),
            });
        } catch (err) { bestEffort('automation/approvalHooks:runOnDecidedHook#3', err); /* the audit row still tells the story */ }
        return { ran: false, error: /** @type {Error} */ (e).message };
    }
}

module.exports = { runOnDecidedHook, _hooksTest: { resolveTemplate, hookScope } };
