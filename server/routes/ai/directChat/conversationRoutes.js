/**
 * Direct Chat — conversation management: conversation CRUD, chat-local
 * session skills, conversation labels, and the per-conversation notebook
 * workspace.
 *
 * Moved verbatim out of routes/ai/directChat.js when the router was split.
 */
// @typecheck
const express = require('express');
const router = express.Router();
const configStore = require('../../../stores/configStore');
const agentStore = require('../../../stores/agentStore');
const { getProviderForModel } = require('../../../core/aiAgent');
const { getAdapter } = require('../../../core/providers');
const { bootstrapSessionSkills } = require('../../../core/tools/sessionSkillRuntime');
const { requireAuth } = require('../../../auth/permissions');
const { usableKbIdsForRequest } = require('../../../core/kb/kbAccess');
const { MAX_ATTACHED_KB_IDS } = require('../../../core/kb/kbSelection');
const { encryptionOpts } = require('./shared');
const { z, typeError } = require('../../../utils/zod');
const { validate } = require('../../../core/http/validate');
const { HttpError } = require('../../../core/http/errors');
const { fallback } = require('../../../utils/bestEffort');
const { loadBootstrapUserContext } = require('../../../usecases/ai/directChat/bootstrapUserContext.mts');

// ── What a caller may send ────────────────────────────────────────────────
// Every schema is `.strict()`: a key the router does not read is a client
// bug, and answering 200 to it means the user watches a setting they typed
// fail to stick with nothing on screen to explain it.

/**
 * An id a caller supplies, in a list. Blank entries are a client bug, not a gap.
 * @param {string} message
 */
const ID = (message) => z.string({ error: typeError({ invalid: message }) }).trim().min(1, message);

const KB_IDS_TEXT = 'Each knowledge base id must be a non-empty string.';
const ConversationPatch = z.object({
    title: z.string({ error: typeError({ invalid: 'A conversation title must be text.' }) }).optional(),
    pinned: z.boolean({ error: typeError({ invalid: 'pinned is true or false.' }) }).optional(),
    labels: z.array(ID('Each label id must be a non-empty string.'),
        { error: typeError({ invalid: 'labels must be a list of label ids.' }) }).optional(),
    knowledgeBaseIds: z.array(ID(KB_IDS_TEXT), { error: typeError({ invalid: 'knowledgeBaseIds must be an array.' }) })
        .max(MAX_ATTACHED_KB_IDS, `At most ${MAX_ATTACHED_KB_IDS} knowledge bases`)
        // The route asks the access layer about each id, so the same id twice
        // is the same question twice.
        .transform((ids) => [...new Set(ids)])
        .optional(),
}).strict();

const RegenerateBody = z.object({
    message: z.string({ error: typeError({ invalid: 'message must be text.' }) }).trim().optional(),
    // The prompt is written for a place, so an absent or blank zone is UTC
    // rather than a refusal — the caller did not claim a zone, it has none.
    timezone: z.string({ error: typeError({ invalid: 'timezone must be text.' }) }).trim().optional()
        .transform((v) => v || 'UTC'),
}).strict();

const ImportSkillBody = z.object({
    name: z.string({ error: typeError({ invalid: 'A skill name must be text.' }) }).trim().min(1).max(120).optional(),
    isShared: z.boolean({ error: typeError({ invalid: 'isShared is true or false.' }) }).default(false),
    dynamicActivation: z.boolean({ error: typeError({ invalid: 'dynamicActivation is true or false.' }) }).default(true),
}).strict();

const LABEL_NAME = 'A label needs a name.';
const LabelBody = z.object({
    name: z.string({ error: LABEL_NAME }).trim().min(1, LABEL_NAME).max(120),
    color: z.string({ error: typeError({ invalid: 'A label colour must be text.' }) }).trim().min(1).max(32).default('#6366f1'),
}).strict();

/** Every field optional: renaming a label must not have to resend its colour. */
const LabelPatch = LabelBody.partial();

const WorkspaceBody = z.object({
    // The store refuses a non-string with INVALID_WORKSPACE_CONTENT, which the
    // client swallowed as a 500; said here, the caller learns which field.
    content: z.string({ error: typeError({ invalid: 'Workspace content must be a string' }) }).default(''),
    notebookId: z.string({ error: typeError({ invalid: 'notebookId must be text.' }) }).trim().min(1).nullish()
        .transform((v) => v ?? null),
}).strict();

// ─── Conversation CRUD ───────────────────────────────────────────

/**
 * The messages of a conversation as the person is shown them (usecases/ai/directChat/interruptedTurn.js shownMessages).
 * @param {import('express').Request} req @param {string} userId @param {unknown} messages
 */
async function shownConversationMessages(req, userId, messages) {
    const { shownMessages } = require('../../../usecases/ai/directChat/interruptedTurn');
    const { personLocale } = require('../../../i18n/personLocale.mts');
    const { translate } = require('../../../i18n/translate');
    return shownMessages(messages, { locale: await personLocale(req, userId), translate });
}

router.get('/direct/conversations', requireAuth, async (req, res) => {
    const userId = req.session.user.id;
    const conversations = await agentStore.listDirectConversations(userId);
    res.json(conversations);
});

router.get('/direct/conversations/:id', requireAuth, async (req, res) => {
    const userId = req.session.user.id;
    const conv = await agentStore.getDirectConversation(req.params.id, userId, encryptionOpts(req));
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    // ── Attached knowledge bases: CHECKED AGAIN, ON EVERY READ ──────
    //
    // Being stored is not a permission. A base can be unpublished, pulled
    // out of a group, switched off for chat or deleted after it was
    // attached — and on a shared thread the READER is not necessarily the
    // owner who attached it. So the same check the turn runs
    // (kbVisibility + usage_contexts) runs here, and the client is handed
    // only what survives it.
    //
    // The raw column is stripped rather than shipped alongside: leaving
    // both on the payload would put an unfiltered list one property away
    // from the honest one, and something would eventually read the wrong
    // one. `knowledgeBaseIds` is the whole answer.
    //
    // A project member reading a colleague's SHARED thread gets the
    // transcript and what they may do with it, not the owner's own state
    // around it (./sharedDirectRead.js).
    let payload;
    if (conv.user_id !== userId) {
        const { resolveConversationAccess } = require('../../../stores/agent/conversationAccess');
        const access = await resolveConversationAccess(conv.id, userId, 'direct');
        if (!access) return res.status(404).json({ error: 'Conversation not found' });
        payload = require('../../../usecases/ai/directChat/sharedDirectRead').directMemberView(conv, access);
    } else {
        payload = { ...conv };
        delete payload.knowledge_base_ids;
    }
    payload.knowledgeBaseIds = await usableKbIdsForRequest(req, conv.knowledgeBaseIds);
    // An answer that lost its ending shows its calm line, never the note kept for the model.
    payload.messages = await shownConversationMessages(req, userId, payload.messages);
    res.json(payload);
});

router.get('/direct/conversations/:id/session-skills', requireAuth, async (req, res) => {
    const userId = req.session.user.id;
    const conv = await agentStore.getDirectConversation(req.params.id, userId, encryptionOpts(req));
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    const skills = Array.isArray(conv.sessionSkills) ? conv.sessionSkills : [];
    const activated = Array.isArray(conv.activatedSessionSkillIds) ? conv.activatedSessionSkillIds : [];
    res.json({
        skills,
        activatedSkillIds: activated,
        modelTier: conv.model_tier || 'fast',
    });
});

// Regenerate the chat-local session-skill set for a Standard-tier conversation.
// Body: { message? }   — optional refining prompt. If absent, re-uses the
//                          first user message from the conversation.
// Resets `activatedSessionSkillIds` since the new ids won't match the old ones.
router.post('/direct/conversations/:id/session-skills/regenerate', requireAuth, validate({ body: RegenerateBody }), async (req, res) => {
    const userId = req.session.user.id;
    const conv = await agentStore.getDirectConversation(req.params.id, userId, encryptionOpts(req));
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });

    // Resolve the tier the conversation uses; we only regenerate for Standard.
    const userStoreForOrg = require('../../../stores/userStore');
    const callerForOrg = await userStoreForOrg.getUser(userId);
    const callerOrgId = callerForOrg?.organizationId || null;
    const { isEUModeActive } = require('../../../core/llm/modelResolver');
    const { isEU } = await isEUModeActive({ userOrgId: callerOrgId, userId }).catch(() => ({ isEU: false }));
    const tiersKey = isEU ? 'chat_model_tiers_eu' : 'chat_model_tiers';
    const tiers = (await configStore.getConfig(tiersKey)) || {};
    const tier = tiers.standard || {};
    if (!tier.modelId) {
        return res.status(400).json({ error: 'Standard tier is not configured.' });
    }

    // Pick the bootstrap model (cheap if configured, otherwise main).
    let bootstrapModelId = tier.bootstrapModelId || tier.modelId;
    let bootstrapConfig;
    try {
        bootstrapConfig = await getProviderForModel(bootstrapModelId);
    } catch (_) {
        // Cheap model unavailable — fall back to the main tier model.
        bootstrapConfig = await getProviderForModel(tier.modelId);
        bootstrapModelId = tier.modelId;
    }
    const bootstrapAdapter = getAdapter(bootstrapConfig.providerType, (bootstrapConfig.url || '').replace(/\/+$/, ''));

    // Determine the seed message — body override > first user message > placeholder.
    const overrideMessage = req.body.message || null;
    const firstUserMsg = (Array.isArray(conv.messages) ? conv.messages : []).find(m => m.role === 'user')?.content;
    const seedMessage = overrideMessage || firstUserMsg || '[No prior user text — derive broadly useful skills.]';

    // Pull user/org context for tone/language tailoring.
    let userContext = null;
    try {
        userContext = await loadBootstrapUserContext(require('../../../stores/userStore'), userId, req.session?.user?.language);
    } catch (err) { fallback('routes/ai/directChat/conversationRoutes:anon', err); /* non-fatal */ }

    const newSkills = await bootstrapSessionSkills({
        adapter: bootstrapAdapter,
        apiKey: bootstrapConfig.apiKey,
        apiUrl: (bootstrapConfig.url || '').replace(/\/+$/, ''),
        modelId: bootstrapModelId,
        message: seedMessage,
        timezone: req.body.timezone,
        userContext,
    });

    // Persist new skills + reset activations & completions. Preserve existing messages.
    const existingMessages = Array.isArray(conv.messages) ? conv.messages : [];
    await agentStore.updateDirectConversation(req.params.id, existingMessages, userId, {
        sessionSkills: newSkills,
        activatedSessionSkillIds: [],
        completedSessionSkillIds: [],
        sessionSkillsCompletions: [],
    }, encryptionOpts(req));

    res.json({ success: true, skills: newSkills, activatedSkillIds: [], completedSkillIds: [] });
});

// Delete one chat-local session skill from a conversation.
router.delete('/direct/conversations/:id/session-skills/:skillId', requireAuth, async (req, res) => {
    const userId = req.session.user.id;
    const conv = await agentStore.getDirectConversation(req.params.id, userId, encryptionOpts(req));
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });

    const sessionSkills = Array.isArray(conv.sessionSkills) ? conv.sessionSkills : [];
    const skillId = req.params.skillId;
    const nextSkills = sessionSkills.filter(s => s.id !== skillId);
    if (nextSkills.length === sessionSkills.length) {
        return res.status(404).json({ error: 'Session skill not found' });
    }
    const nextActivated = (Array.isArray(conv.activatedSessionSkillIds) ? conv.activatedSessionSkillIds : []).filter(id => id !== skillId);
    const nextCompleted = (Array.isArray(conv.completedSessionSkillIds) ? conv.completedSessionSkillIds : []).filter(id => id !== skillId);
    const nextCompletions = (Array.isArray(conv.sessionSkillsCompletions) ? conv.sessionSkillsCompletions : []).filter(c => c?.skillId !== skillId);

    const existingMessages = Array.isArray(conv.messages) ? conv.messages : [];
    await agentStore.updateDirectConversation(req.params.id, existingMessages, userId, {
        sessionSkills: nextSkills,
        activatedSessionSkillIds: nextActivated,
        completedSessionSkillIds: nextCompleted,
        sessionSkillsCompletions: nextCompletions,
    }, encryptionOpts(req));

    res.json({ success: true, skills: nextSkills, activatedSkillIds: nextActivated, completedSkillIds: nextCompleted });
});

router.post('/direct/conversations/:id/session-skills/:skillId/import', requireAuth, validate({ body: ImportSkillBody }), async (req, res) => {
    const userId = req.session.user.id;
    const conv = await agentStore.getDirectConversation(req.params.id, userId, encryptionOpts(req));
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });

    const sessionSkills = Array.isArray(conv.sessionSkills) ? conv.sessionSkills : [];
    const source = sessionSkills.find(s => s.id === req.params.skillId);
    if (!source) return res.status(404).json({ error: 'Session skill not found' });

    const userStore = require('../../../stores/userStore');
    const skillStore = require('../../../stores/skillStore');
    const user = await userStore.getUser(userId);
    const orgId = user?.organizationId || null;
    if (!orgId) return res.status(400).json({ error: 'No organization found' });

    const created = await skillStore.createSkill({
        orgId,
        userId,
        name: req.body.name || source.name,
        description: source.description || '',
        instructions: source.instructions || '',
        workflow: source.workflow || '',
        rules: source.rules || '',
        examples: source.examples || '',
        icon: '⚡',
        isShared: req.body.isShared,
        dynamicActivation: req.body.dynamicActivation,
    });

    res.json({ success: true, skill: created });
});

// Rename / pin / label / attach knowledge bases to a direct conversation
router.patch('/direct/conversations/:id', requireAuth, validate({ body: ConversationPatch }), async (req, res) => {
    try {
        const userId = req.session.user.id;
        const { title, pinned, labels, knowledgeBaseIds } = req.body;
        const conv = await agentStore.getDirectConversation(req.params.id, userId, encryptionOpts(req));
        if (!conv) return res.status(404).json({ error: 'Conversation not found' });

        // ── Attaching a knowledge base is a READ GRANT ──────────────────
        //
        // From here on the turn searches whatever is in this list, and the
        // ingest layer (core/localKBIngest) does no tenant filtering of its
        // own — the id list IS its access boundary. So an id the caller may
        // not use is a HARD 400 naming the offending ids, the same contract
        // the project linker enforces (routes/projects.js
        // validateKnowledgeBaseIds), never a silent drop: quietly saving four
        // of five bases leaves the picker showing a fifth the server refused.
        //
        // The check is `usableKbIdsForRequest`, i.e. the RETRIEVAL rule —
        // strictly narrower than the linker's read check, because "saved" has
        // to mean "will actually be used". An org admin's bypass and a base
        // its owner switched off for chat both fail here, and both would
        // otherwise be accepted and then silently ignored every turn.
        /** @type {string[] | null} */
        let nextKbIds = null;
        if (knowledgeBaseIds !== undefined) {
            const usable = await usableKbIdsForRequest(req, knowledgeBaseIds);
            const invalid = knowledgeBaseIds.filter(id => !usable.includes(id));
            if (invalid.length > 0) {
                return res.status(400).json({ error: 'One or more knowledge bases are not available', invalid });
            }
            nextKbIds = usable;
        }

        if (title !== undefined) await agentStore.updateDirectConversationTitle(req.params.id, title, userId);
        if (pinned !== undefined) await agentStore.pinDirectConversation(req.params.id, pinned, userId);
        if (labels !== undefined) await agentStore.setDirectConversationLabels(req.params.id, labels, userId);
        if (nextKbIds !== null) {
            // getDirectConversation admits any project VIEWER of a shared
            // thread, and the store write is owner-scoped. Answering
            // `{success:true}` on a write that matched no row would leave the
            // picker showing a selection the database never took — so say so.
            const written = await agentStore.setDirectConversationKnowledgeBases(req.params.id, nextKbIds, userId);
            if (!written) {
                return res.status(403).json({ error: 'Only the owner can change the attached knowledge bases' });
            }
            return res.json({ success: true, knowledgeBaseIds: nextKbIds });
        }
        res.json({ success: true });
    } catch (e) {
        // A schema that has not migrated yet is not "you are not the owner".
        if (e?.code === 'KB_COLUMN_MISSING') {
            throw new HttpError(503, 'kb_column_missing', 'Knowledge bases cannot be attached until the database has migrated');
        }
        throw e;
    }
});

// ─── Conversation Label CRUD ───
router.get('/labels', requireAuth, async (req, res) => {
    const labels = await agentStore.listLabels(req.session.user.id);
    res.json(labels);
});

router.post('/labels', requireAuth, validate({ body: LabelBody }), async (req, res) => {
    const { name, color } = req.body;
    const label = await agentStore.createLabel(req.session.user.id, name, color);
    res.json(label);
});

router.patch('/labels/:id', requireAuth, validate({ body: LabelPatch }), async (req, res) => {
    const { name, color } = req.body;
    if (!(await agentStore.updateLabel(req.params.id, req.session.user.id, { name, color })) && (name !== undefined || color !== undefined)) return res.status(404).json({ error: 'Label not found' });
    res.json({ success: true });
});

router.delete('/labels/:id', requireAuth, async (req, res) => {
    if (!(await agentStore.deleteLabel(req.params.id, req.session.user.id))) return res.status(404).json({ error: 'Label not found' });
    res.json({ success: true });
});

router.delete('/direct/conversations/:id', requireAuth, async (req, res) => {
    const userId = req.session.user.id;
    // With the versions and previews its files left in storage (usecases/files/conversationFileCleanup.mts).
    const cleanup = require('../../../usecases/files/conversationFileCleanup.mts');
    const success = await cleanup.deleteConversationWithFiles({ conversationId: req.params.id, userId }, cleanup.directConversationCleanupDeps(encryptionOpts(req).encryptionKey || null));
    if (!success) return res.status(404).json({ error: 'Conversation not found' });
    res.json({ success: true });
});

// Get workspace content for a direct conversation
router.get('/direct/conversations/:id/workspace', requireAuth, async (req, res) => {
    const userId = req.session.user.id;
    const conv = await agentStore.getDirectConversation(req.params.id, userId, encryptionOpts(req));
    // The workspace is the OWNER's side panel, not part of a shared
    // thread: a project member who may read the conversation gets the
    // same 404 as a stranger (the agent side answers the same way).
    if (!conv || conv.user_id !== userId) return res.status(404).json({ error: 'Conversation not found' });
    // Render-time un-tokenisation. The stored workspace_content keeps the
    // raw `[person_N]` tokens so the AI can re-read them via notebook_read
    // in a later turn; this endpoint reaches the user, so swap them back
    // to real values. Async getter so an open-after-server-restart hits the
    // DB hydrate path in dlpRunner.
    const { restoreTokens } = require('../../../core/privacy/piiDetection');
    const _convMap = await require('../../../core/dlp/dlpRunner').getConversationTokenMapAsync(req.params.id);
    const { resolveWorkspaceContent } = require('../../../integrations/workspaceTools');
    const content = await resolveWorkspaceContent({
        notebookId: conv.workspace_notebook_id,
        userId,
        fallbackContent: conv.workspace_content,
    });
    res.json({
        content: restoreTokens(content, _convMap),
        notebookId: conv.workspace_notebook_id || null,
    });
});

// Update workspace content for a direct conversation
router.put('/direct/conversations/:id/workspace', requireAuth, validate({ body: WorkspaceBody }), async (req, res) => {
    try {
        const userId = req.session.user.id;
        const conv = await agentStore.getDirectConversation(req.params.id, userId, encryptionOpts(req));
        if (!conv) return res.status(404).json({ error: 'Conversation not found' });
        const { content, notebookId } = req.body;
        // A NEW link needs edit rights on the notebook: the chat's notebook
        // tools write through it (integrations/workspaceTools.js).
        if (notebookId && notebookId !== conv.workspace_notebook_id) {
            const refusal = await require('../../../integrations/workspaceTools').notebookLinkRefusal(notebookId, userId);
            if (refusal) return res.status(refusal.status).json({ error: refusal.error });
        }
        // userId is REQUIRED by the store — the workspace is owner-only and there
        // is no unscoped form. Omitting it threw CALLER_USER_ID_REQUIRED straight
        // into the catch below, which answered 500; the client swallows that, so
        // every direct-chat notebook save silently lost its content.
        await agentStore.updateDirectConversationWorkspace(req.params.id, content, notebookId, userId);
        res.json({ success: true });
    } catch (e) {
        if (e?.code === 'INVALID_WORKSPACE_CONTENT') return res.status(400).json({ error: 'Workspace content must be a string' });
        if (e?.code === 'WORKSPACE_CONTENT_TOO_LARGE') return res.status(413).json({ error: 'Workspace content is too large' });
        throw e;
    }
});

module.exports = router;
