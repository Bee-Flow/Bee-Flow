// @typecheck
/**
 * Builder tools — draft persistence: the write-through to the automations
 * table (create on first mutation, update thereafter, finalize gate).
 * Required from within automation/builderTools/ and the ../builderTools
 * facade.
 */

const { rememberDraftRevision } = require('../../shared/automation/draftRevision');
const automationStore = require('../../stores/automationStore');
const { validateDefinition } = require('../validate');
const { getDeliverableEvents } = require('../deliverableEvents');
const { syncDatatableUsage } = require('../datatableUsageSync');
const { syncKbSources } = require('../../core/kb/kbSourceSync');
const log = require('../../telemetry/log');
const { collectPendingRefs } = require('./pendingDatatables');
const { fallback } = require('../../utils/bestEffort');

/**
 * validateDefinition's `availableBlocks` map from the picker list on the draft
 * wrapper (builderPickerCatalog.buildBlockPickerForUser); null when the list
 * was not read, which leaves the call_block check structural.
 * @param {unknown} list
 */
function blocksByIdOf(list) {
    if (!Array.isArray(list)) return null;
    return Object.fromEntries(list.filter(b => b && typeof b.id === 'string')
        .map(b => [b.id, { title: b.name, params: b.inputs || [], outputFields: b.outputs || [] }]));
}

/**
 * Persist the draft to the automations table. Creates a row on the first
 * call and updates thereafter. Setting `finalize:true` flips is_draft to
 * false (still inactive — user must Activate explicitly).
 *
 * Resolves to the stored row; `error` is set when the store refused the write
 * and `validationErrors` when the draft was saved but is not yet valid.
 * @param {import('../mcpBuilder').McpDraftWrap & Pick<import('./refCheck').BuilderWrap, '_blocks'>} draftWrap
 * @param {{ finalize?: boolean }} [opts]
 * @returns {Promise<Awaited<ReturnType<typeof automationStore.createAutomation>> & { error?: string, validationErrors?: object[] }>}
 */
async function persistDraft(draftWrap, { finalize = false } = {}) {
    const def = draftWrap.def;
    // A "pending:<n>" id names a table that was only PROPOSED in a preview. It
    // is swapped for a real id when the user applies; a draft that still holds
    // one must never reach the database (a saved flow pointing at a table that
    // does not exist). The preview path never persists, so this is the net for
    // the one that does.
    if (collectPendingRefs(def).size) {
        throw Object.assign(new Error('The definition still points at a table that was proposed but never created (pending:…).'), { code: 'datatable_pending' });
    }
    /**
     * The agent gate, on the ONLY storage path of the builder.
     *
     * `validateDefinition` is the pure pass and cannot look into the database to see whether an agent exists,
     * is published and is shared with this owner — so the catalogue is built here and passed on, exactly like
     * the assignee and knowledge-base gates below.
     *
     * Without this, `builder_replace_step` was the only path to which `builder_update_step` forwards the model
     * ("so the permission check runs on it") while no check at all stood there: an agent relink passed every
     * save-time check, and the promise in the tool description was precisely the reason that the model chose
     * that path.
     *
     * Fail-open as a whole (`null` ⇒ the rule is skipped) — see automation/agentCatalog.js. The run remains
     * the real gate.
     */
    /** @type {Set<string> | null} */
    let availableAgents = null;
    if (draftWrap.userId) {
        try {
            const { agentCatalogForOwner } = require('../../core/automationModel/agentCatalog');
            availableAgents = await agentCatalogForOwner(def, draftWrap.userId);
        } catch (e) {
            log.warn(`[builderTools] agent check skipped: ${/** @type {Error} */ (e).message}`);
        }
    }
    // A Solution's variables are set at run time (stageVars.runVarsFor), so a
    // `vars.<name>` that reads one is not unset (validate/varsWriters.mts); the
    // names come from the automation's project, which only a saved row knows.
    /** @type {Set<string> | null} */
    let knownVarNames = null;
    if (draftWrap.automationId) {
        try {
            const row = await automationStore.getAutomation(draftWrap.automationId);
            knownVarNames = row ? await require('../liveSideEffects').knownVarNamesFor(def, row) : null;
        } catch (e) {
            log.warn(`[builderTools] variable names skipped: ${/** @type {Error} */ (e).message}`);
        }
    }
    // The call_block gate (validate/callBlock.js) reads the same "Building blocks"
    // list the builder checked against; without one only the structure is checked.
    const validation = validateDefinition(def, { deliverableEvents: getDeliverableEvents(), availableAgents, availableBlocks: blocksByIdOf(draftWrap._blocks), knownVarNames });
    // Approval assignees must belong to the owner's org — the DB half of the
    // rule (shape lives in validate.js). Reported like any other validation
    // error so the model self-corrects instead of persisting a stranger.
    if (draftWrap.userId) {
        try {
            const assigneeErrors = await require('../approvalService').validateApprovalAssignees(def, draftWrap.userId);
            if (assigneeErrors.length) {
                validation.ok = false;
                validation.errors = [...(validation.errors || []), ...assigneeErrors.map(e => ({ code: 'approval.assignee_invalid', severity: 'error', ...e }))];
            }
        } catch (e) {
            log.warn(`[builderTools] assignee validation skipped: ${/** @type {Error} */ (e).message}`);
        }
        /**
         * The knowledge-base gate, same shape as the assignee rule above and
         * for the same reason: `validateDefinition` is the pure pass and cannot
         * read `knowledge_bases`. Without this the AI and MCP builders were the
         * one authoring surface that could finalize an automation writing to a base
         * its owner may not touch — while `builder_add_knowledge_write`'s own
         * description promises the save refuses exactly that.
         *
         * Reported as a validation error so the model self-corrects and picks a
         * base it may use, rather than persisting one that is refused at run
         * time on every run.
         */
        try {
            const { kbStepFindings } = require('../../core/kb/automationKbCheck');
            const kbFindings = await kbStepFindings(def, {
                orgId: draftWrap.orgId || null,
                userId: draftWrap.userId,
                stage: finalize ? 'activate' : 'draft',
            });
            const blocking = kbFindings.filter(f => f.severity === 'error');
            if (blocking.length) {
                validation.ok = false;
                validation.errors = [...(validation.errors || []), ...blocking];
            }
        } catch (e) {
            log.warn(`[builderTools] knowledge-base check skipped: ${/** @type {Error} */ (e).message}`);
        }
    }
    const triggerType = def.trigger?.kind || 'manual';
    const scheduleCron = def.trigger?.schedule?.cron || null;
    const scheduleTz = /** @type {{ tz?: string } | undefined} */ (def.trigger?.schedule)?.tz || 'Europe/Amsterdam';

    // Only flip is_draft:false when the definition actually validates —
    // finalize is a request, not a command. Without this gate, a caller
    // asking to finalize an invalid draft got is_draft permanently flipped
    // to false HERE, before the route's own post-hoc validation check ever
    // ran — and nothing ever reverted it on that later rejection.
    const canFinalize = finalize && validation.ok;

    if (!draftWrap.automationId) {
        // Resolve the org from the user record when the session didn't carry
        // it — a builder automation created with organization_id NULL bypasses
        // the org Privacy Shield at run time. Best-effort; keep null if the
        // user genuinely has no org.
        let orgId = draftWrap.orgId || null;
        if (!orgId && draftWrap.userId) {
            try {
                const userStore = require('../../stores/userStore');
                const u = await userStore.getUser(draftWrap.userId);
                orgId = u?.organizationId || null;
                if (orgId) draftWrap.orgId = orgId; // memoize for subsequent updates
            } catch (err) { fallback('automation/builderTools/persistence:persistDraft', err); /* keep null */ }
        }
        // Create a draft row.
        const a = await automationStore.createAutomation({
            userId: draftWrap.userId,
            organizationId: orgId,
            title: draftWrap.title || 'Untitled automation',
            description: draftWrap.description || '',
            definition: def,
            triggerType,
            scheduleCron,
            scheduleTz,
            createdFromChatId: draftWrap.builderSessionId,
            // A draft Cowork makes for one of its items is that item's, not the person's (stores/automationStore/personFacing.mts).
            coworkScheduleId: draftWrap.coworkScheduleId || null,
        });
        draftWrap.automationId = a.id;
        rememberDraftRevision(draftWrap, a);
        // The builder writes datatable steps like any other author, and this is
        // the only save path it has — without this its automations never appear in
        // "used by", so the destructive-change guard cannot see them either.
        await syncDatatableUsage(a.id, orgId, def, { label: 'builderTools' });
        await syncKbSources(a.id, def, { userId: draftWrap.userId, title: a.title });
        if (canFinalize) {
            return automationStore.updateAutomation(a.id, { isDraft: false }, draftWrap.userId, { expectedRevision: draftWrap.draftRevision });
        }
        if (finalize && !validation.ok) /** @type {typeof a & { validationErrors?: unknown }} */ (a).validationErrors = validation.errors;
        return a;
    }
    // Update existing row. Snapshot the stored definition FIRST: when the
    // automation is ACTIVE the trigger config below has to be compared against
    // what its subscriptions and schedule rows were built from.
    let prior = null;
    try { prior = await automationStore.getAutomation(draftWrap.automationId); } catch (err) { fallback('automation/builderTools/persistence:persistDraft#2', err); /* treated as unchanged */ }
    const updates = {
        title: draftWrap.title || undefined,
        description: draftWrap.description || undefined,
        definition: def,
        triggerType,
        scheduleCron,
        scheduleTz,
    };
    if (canFinalize) updates.isDraft = false;
    // Keep the revision this turn actually read, even if a different tab
    // wrote between that read and the side-effect lookups above.
    const u = await automationStore.updateAutomation(draftWrap.automationId, updates, draftWrap.userId, {
        expectedRevision: draftWrap.draftRevision,
    });
    rememberDraftRevision(draftWrap, u);
    await syncDatatableUsage(draftWrap.automationId, draftWrap.orgId || u?.organizationId || null, def,
        { label: 'builderTools' });
    await syncKbSources(draftWrap.automationId, def, { userId: draftWrap.userId, title: u?.title || draftWrap.title });
    if (!validation.ok) {
        // Persist anyway (it's a draft) but expose the errors to the caller.
        u.validationErrors = validation.errors;
    }
    await resyncLiveTriggers(draftWrap, prior, u, def);
    return u;
}

/**
 * The MCP builder edits an automation that may already be ACTIVE — and PUT /:id
 * is not on its path, so the re-sync that route does on save never ran here.
 * Result: an app_event trigger whose filter was just changed kept firing on
 * the OLD subscription row, and a new or changed secondary schedule never got
 * its automation_schedules row, until someone deactivated and re-activated.
 *
 * Same gates as the route (fingerprints, so a label edit never re-anchors a
 * poller cursor), same helpers, best-effort: a sync failure is logged and the
 * save stands — the definition is the source of truth and the next activate
 * repairs the rows.
 */
async function resyncLiveTriggers(draftWrap, prior, saved, def) {
    if (!saved?.isActive) return;
    // Handoff 5: an automation with a live version runs (and is triggered by) the
    // LIVE definition; this save changed only the working copy. Its triggers
    // are re-registered when it is published (routes/automation/activate.js).
    if (saved.liveVersion != null) return;
    const priorDef = prior?.definition || null;
    const { syncAppEventSubscription, hasAppEventTrigger, appEventFingerprint } = require('../subscriptionSync');
    const { syncSchedules, scheduleFingerprint } = require('../scheduleSync');
    if ((hasAppEventTrigger(def) || hasAppEventTrigger(priorDef))
        && appEventFingerprint(def) !== appEventFingerprint(priorDef)) {
        try { await syncAppEventSubscription(draftWrap.automationId, draftWrap.userId || saved.userId, def); }
        catch (e) { log.warn(`[builderTools] subscription re-sync failed for ${draftWrap.automationId}: ${/** @type {Error} */ (e).message}`); }
    }
    if (scheduleFingerprint(def) !== scheduleFingerprint(priorDef)) {
        try { await syncSchedules(draftWrap.automationId, def); }
        catch (e) { log.warn(`[builderTools] schedule re-sync failed for ${draftWrap.automationId}: ${/** @type {Error} */ (e).message}`); }
    }
}

module.exports = {
    persistDraft,
    blocksByIdOf,
};
