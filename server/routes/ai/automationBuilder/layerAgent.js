// @typecheck strict
/**
 * Automation Builder — POST /layer-agent (SSE): build or refine ONE inline
 * flowlet with a focused thinking-model sub-agent, separate from the chat.
 *
 * The body is checked BEFORE the stream opens, so a refusal is a 400 with a
 * sentence (useFlowletAgentStream shows `error` from a non-2xx) instead of an
 * `error` event inside a 200. The check that mattered: `mode` was compared to
 * 'refine' and everything else meant create — so `mode: 'Refine'` with a
 * layerKey built a SECOND flowlet next to the one the user asked to refine,
 * ran the sub-agent on it and saved the automation with both.
 */

const express = require('express');
const log = require('../../../telemetry/log');
const { ignoreGone } = require('../../../utils/bestEffort');
const router = express.Router();
const { z, typeError } = require('../../../utils/zod');
const { validate } = require('../../../core/http/validate');

const { getUserTierMap } = require('../../../core/llm/modelResolver');
const { applyToolCall } = require('../../../automation/builderTools');
const { runLayerAgent, resolveLayerAgentModel } = require('../../../automation/flowletAgent');
const { buildCatalogForUser } = require('../../../automation/builderCatalog');
const { buildDatatableCatalogForUser } = require('../../../automation/builderDatatableCatalog');
const { openSse } = require('../../../core/http/sseHelpers');
const { requireAuth } = require('../../../auth/permissions');
const { layerAgentRateLimit } = require('../../../usecases/ai/automationBuilder/rateLimits');
const { loadOrCreateDraft, persistDraftWrap } = require('../../../usecases/ai/automationBuilder/builderDraft');
const { ExpectedRevision } = require('../../../usecases/automation/editorDraft');
const { sessionUser } = require('../../../core/http/sessionUser');

const SAVE_FIRST = 'Save the automation first, then build a flowlet.';
const INSTRUCTION_TEXT = 'An instruction is required.';

const LayerAgentBody = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({
    automationId: z.string({ error: typeError({ required: SAVE_FIRST, invalid: 'automationId is the id of the saved automation.' }) })
        .trim().min(1, SAVE_FIRST),
    expectedRevision: ExpectedRevision,
    instruction: z.string({ error: INSTRUCTION_TEXT })
        .trim().min(1, INSTRUCTION_TEXT),
    mode: z.enum(['create', 'refine'], { error: () => "mode is 'create' or 'refine'." }).default('create'),
    // The hook sends null for both when it has nothing to say.
    layerKey: z.string({ error: typeError({ invalid: 'layerKey is the key of the flowlet to refine.' }) }).trim().nullish(),
    title: z.string({ error: typeError({ invalid: 'A flowlet title is text.' }) }).trim().nullish(),
}).strict().superRefine((body, ctx) => {
    if (body.mode === 'refine' && !body.layerKey) {
        ctx.addIssue({ code: 'custom', path: ['layerKey'], message: 'Refining needs the layerKey of the flowlet to refine.' });
    }
    // A key without mode 'refine' is a refinement that lost its mode — and
    // create would have built a new flowlet beside the one it names.
    if (body.mode === 'create' && body.layerKey) {
        ctx.addIssue({ code: 'custom', path: ['mode'], message: "A layerKey names a flowlet to refine: send mode 'refine' with it. 'create' always builds a new one." });
    }
}));

/**
 * @param {import('./turnSetup').BuilderDraftWrap} draft
 * @param {string | undefined} expected
 */
function draftRefusal(draft, expected) {
    if (!draft.automationId) return { error: SAVE_FIRST };
    if (expected && expected !== draft.draftRevision) {
        return { code: 'automation_changed', error: 'This automation has changed. Review the saved version before trying again.' };
    }
    return null;
}

/**
 * Return the normalized definition and revision of this same write.
 * The editor can then adopt the result without issuing another PUT.
 * @param {import('./turnSetup').BuilderDraftWrap} draft
 */
async function saveFlowlet(draft) {
    const saved = await persistDraftWrap(draft);
    return {
        definition: saved.definition, automationId: saved.id,
        version: saved.version, draftRevision: draft.draftRevision,
    };
}

/**
 * POST /layer-agent — SSE. Build or refine ONE inline flowlet with a focused
 * thinking-model sub-agent, SEPARATE from the chat (no chat history touched).
 * Powers the Flowlets panel's "Build a flowlet with AI" / "Refine with AI".
 *
 * Body: { automationId, instruction, mode:'create'|'refine', layerKey?, title? }
 * Events: builder_session, layer_agent_start, tool_call (per sub-agent step),
 *         layer_agent_done, draft (final definition), done | error.
 */
router.post('/layer-agent', requireAuth, layerAgentRateLimit, validate({ body: LayerAgentBody }), async (req, res) => {
    const userId = sessionUser(req).id;
    const { automationId, instruction, mode, layerKey: existingKey, title } = req.body;

    // Flush headers + 10s heartbeat — the flowlet agent (with sub-agents)
    // can run for a while; without pings an upstream gateway idle-times-out
    // and the embedded app sees a false 504. Auto-stops on res close/finish.
    const { send, stopHeartbeat: stopLayerHeartbeat } = openSse(res, { heartbeat: true, flush: true });

    try {
        const { userHasBetaFeature } = require('../../../core/entitlements/betaFeatures');
        if (!(await userHasBetaFeature(userId, 'automations', req.session))) {
            send('error', { error: 'The Automations beta is not enabled for your organisation.' });
            return res.end();
        }
        // The flowlet agent operates on the SAVED automation — make sure one
        // exists (the panel calls ensureAutomationCreated first, but guard).
        /** @type {import('./turnSetup').BuilderDraftWrap} */
        const draftWrap = await loadOrCreateDraft({ userId, builderSessionId: null, automationId });
        const refusal = draftRefusal(draftWrap, req.body.expectedRevision);
        if (refusal) {
            send('error', refusal);
            return res.end();
        }
        draftWrap.orgId = req.session?.user?.organizationId || null;
        send('builder_session', { automationId: draftWrap.automationId });

        const userOrgForTiers = req.session?.user?.organizationId || null;
        const modelId = await resolveLayerAgentModel({ userOrgId: userOrgForTiers, userId });
        // Null means neither the thinking nor the fast tier is configured for
        // this workspace. Say so — the alternative was a hardcoded default
        // model nobody here picked (see modelResolver.resolveModelForTierName).
        if (!modelId) {
            send('error', { error: 'No AI model is configured for this workspace. Set a model tier first.' });
            return res.end();
        }
        /** @type {import('./turnSetup').BuilderTurn['catalog']} */
        const catalog = await buildCatalogForUser(userId, req.session);
        // Same datatable catalog the main builder gets (chatStream.js): without
        // it the flowlet sub-agent saw no "Datatables you may use" block and the
        // datatable builder ran with a permissive null gate.
        try { draftWrap._datatables = await buildDatatableCatalogForUser(userId); }
        catch (e) { log.warn('[LayerAgent] datatable catalog unavailable:', e.message); draftWrap._datatables = null; }
        catalog.datatables = draftWrap._datatables;
        // …and the designed documents, for the same reason: without them the
        // sub-agent has no "Documents you may fill" block and fill_document
        // runs against a permissive null gate.
        draftWrap._documentDiscoveryRequired = true;
        try { draftWrap._documents = await require('../../../automation/builderDocumentCatalog').buildDocumentCatalogForUser(userId); }
        catch (e) { log.warn('[LayerAgent] document catalog unavailable:', e.message); draftWrap._documents = null; }
        catalog.documents = draftWrap._documents;
        // …and the agents and knowledge bases, so a flowlet that runs an ai_step
        // on an agent or writes to a base has real ids to use (no app_event
        // providers: a flowlet has no trigger of its own).
        Object.assign(catalog, await require('../../../automation/builderPickerCatalog')
            .buildPickerCatalogsForUser(userId, req.session, catalog, { providers: false }));
        // ai_step modelTier gate: sub-agents may only pick the user's tiers.
        //
        // An unreadable tier map REFUSES, just like the `!modelId` above. It was
        // swallowed silently here, after which `_allowedModelTiers` stayed unset and stepBuilders read that as
        // "everything is allowed": the same configuration source, two opposite answers to "I cannot read it", and the
        // broader of them on the branch that locks in more expensive models in every following run.
        try {
            const tierMap = await getUserTierMap({ userOrgId: userOrgForTiers, userId });
            draftWrap._allowedModelTiers = new Set(['auto', ...Object.keys(tierMap).filter(k => k !== 'swarm')]);
        } catch (e) {
            log.error('[layerAgent] tier map unreadable:', e.message);
            send('error', { error: 'Could not check which models this workspace may use. Try again.' });
            return res.end();
        }

        let layerKey = existingKey;
        if (mode === 'refine') {
            if (!layerKey || !draftWrap.def?.layers?.[layerKey]) {
                send('error', { error: 'That flowlet no longer exists — refresh and try again.' });
                return res.end();
            }
        } else {
            const created = /** @type {{ error?: string, layerKey?: string }} */ (await applyToolCall('builder_create_layer', { title: title || 'New layer' }, draftWrap));
            if (created?.error) { send('error', { error: created.error }); return res.end(); }
            layerKey = created.layerKey;
        }

        send('layer_agent_start', { layerKey, mode });
        let layerClientGone = false;
        const layerAbort = new AbortController();
        // The RESPONSE's close: a POST's request stream closes once its body
        // is read, ahead of this handler, so req 'close' says nothing here.
        res.on('close', () => {
            if (res.writableEnded) return;
            layerClientGone = true;
            try { layerAbort.abort(); } catch (err) { ignoreGone('routes/ai/automationBuilder/layerAgent:abortOnClose', err); }
        });
        const r = await runLayerAgent({
            draftWrap, layerKey: /** @type {string} */ (layerKey), instruction, mode,
            modelId, userId, userOrgId: userOrgForTiers, session: req.session, catalog, send,
            isAborted: () => layerClientGone || res.writableEnded,
            signal: layerAbort.signal,
        });
        send('draft', await saveFlowlet(draftWrap));
        send('layer_agent_done', { layerKey, outputFields: r.outputFields, summary: r.summary });
        send('done', { automationId: draftWrap.automationId, layerKey });
    } catch (e) {
        log.error('[automationBuilder/layer-agent] error:', e.message);
        send('error', { error: e.message });
    } finally {
        stopLayerHeartbeat();
        res.end();
    }
});

module.exports = router;
