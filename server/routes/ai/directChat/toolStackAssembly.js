/** @typedef {import('../../../core/agentRuntime/phaseEvents').PhaseSend} PhaseSend */
// @typecheck
/**
 * Direct Chat — assembly of the per-turn tool stack: prior tool-group
 * activations, skill-scoped app enablement, the shared direct-chat tool
 * builder, built-in tools (reminders, AI tasks, notebook, webpage builder),
 * the user/org media + web-search filters, the deterministic notebook-write
 * gate and progressive tool disclosure. Moved verbatim out of streamTurn.js.
 */

const agentStore = require('../../../stores/agentStore');
const configStore = require('../../../stores/configStore');
const { WORKSPACE_TOOLS } = require('../../../integrations/workspaceTools');
const { BUILDER_TOOLS } = require('../../../integrations/webpageBuilderTools');
const { DOCUMENT_TOOLS } = require('../../../integrations/documentBuilderTools');
const { WEBPAGE_DB_TOOLS } = require('../../../integrations/webpageDbTools');
const { buildDirectChatToolStack } = require('../../../core/tools/directChatToolStack');
const { emitPhase, emitPhaseEnd } = require('../../../core/agentRuntime/phaseEvents');
const { hasPermission } = require('../../../auth/permissions');
const { evaluateNotebookWriteGate } = require('../../../usecases/ai/directChat/notebookWriteGate');
const { encryptionOpts } = require('./shared');
const log = require('../../../telemetry/log');
const { fallback } = require('../../../utils/bestEffort');
const { withholdIncognitoTools } = require('../../../core/conversation/incognito.mts');

/** What Search the internet off takes out of a turn: the search, reading or photographing a page, and the browser. */
const { withoutInternetTools } = require('../../../core/tools/internetTools.mts');

async function assembleToolStack({ req, send, userId, conversationId, resolvedTier, attachments, history, disabledMedia, webSearchEnabled, disableSearchOnUpload, message, notebookspaceContent, activeSkillIds, userOrgForTiers, incognito = false, createImage = /** @type {boolean | null} */ (null), browseWebEnabled = /** @type {boolean | null | undefined} */ (null), askFormUi = false, a2uiUi = false, loadConversation = /** @type {import('../../../usecases/ai/directChat/conversationLoad.mts').ConversationLoader | null} */ (null) }) {
        // ─── Progressive tool disclosure: prior activations ─────────────
        // Which heavy integration groups has this conversation already
        // expanded? Those keep their full schemas (eager) instead of being
        // re-advertised in the catalog. Fetched here (before tool assembly)
        // because the main conversation-metadata load happens much later.
        const toolDisclosure = require('../../../core/tools/toolDisclosure');
        let activatedToolGroups = new Set();
        let disclosureLazyByGroup = null;
        // A shared screen works even without a configured integration. Do
        // not discover credentials, contact apps, or advertise old tool groups
        // to the model. The checked page supplies its own tools after DLP.
        const document = await require('../../../usecases/ai/directChat/oneSpaceOffice.mts').checkOfficeConversation(req, userId, conversationId, loadConversation);
        if (document || require('../../../core/conversation/oneSpacePage.mts').screenOnlyTurn(req)) {
            return {
                imageSwitchedOff: true, toolDisclosure, activatedToolGroups, disclosureLazyByGroup,
                activatedLibrarySkillIds: /** @type {string[]} */ ([]),
                skillApps: { allowedApps: /** @type {string[]} */ ([]), dynamicSkillApps: new Map(), mergedIds: [] },
                directChatTools: /** @type {Awaited<ReturnType<typeof buildDirectChatToolStack>>['tools']} */ ([]),
                baseDirectToolNames: new Set(), n8nOrgId: null,
                notebooksEnabled: false, canUseNotebooks: false, toolCatalogText: '',
                notebookWriteGate: { allowed: false, reason: 'Screen controls only' }, richVisuals: false,
            };
        }
        if (conversationId) {
            try {
                // The turn's one read of the conversation (usecases/ai/directChat/conversationLoad.mts), shared with the history and the skill setup.
                const _convGroups = await (loadConversation?.(conversationId)
                    ?? agentStore.getDirectConversation(conversationId, userId, { restore: false, ...encryptionOpts(req) }));
                if (Array.isArray(_convGroups?.activatedToolGroups)) {
                    activatedToolGroups = new Set(_convGroups.activatedToolGroups);
                }
            } catch (err) { fallback('routes/ai/directChat/toolStackAssembly:assembleToolStack', err); /* non-fatal — fall back to no pre-activations */ }
        }

        // ─── Skill-scoped app enablement ─────────────────────────
        // Library skills can carry their own enabledIntegrations. Static
        // skills contribute their apps for the whole conversation; dynamic
        // skills only after the model calls activate_skill (activations
        // persist in conversation meta, key distinct from the session-skill
        // activatedSessionSkillIds). Entitlement + credential gates stay
        // inside getIntegrationTools — this only bypasses the per-user toggle.
        let activatedLibrarySkillIds = [];
        if (conversationId) {
            try {
                const _skillMeta = await agentStore.getDirectConversationMeta(conversationId, userId, encryptionOpts(req));
                if (Array.isArray(_skillMeta?.activatedSkillIds)) activatedLibrarySkillIds = [..._skillMeta.activatedSkillIds];
            } catch (err) { fallback('routes/ai/directChat/toolStackAssembly:assembleToolStack#2', err); /* best-effort — worst case dynamic skill apps need re-activation */ }
        }
        let skillApps = { allowedApps: [], dynamicSkillApps: new Map(), mergedIds: [] };
        try {
            const { resolveSkillAppAllowlist } = require('../../../core/tools/skillInjection');
            skillApps = await resolveSkillAppAllowlist({
                attachedSkillIds: [], // direct chat has no agent => no attached skills
                sessionSkillIds: Array.isArray(activeSkillIds) ? activeSkillIds : [],
                activatedSkillIds: activatedLibrarySkillIds,
                orgId: userOrgForTiers,
                userId,
            });
        } catch (skillErr) {
            log.warn('[DirectChat] Skill app allowlist resolution failed:', /** @type {Error} */ (skillErr).message);
        }

        // Load tier components + integration tools via the shared builder
        // (core/directChatToolStack — the same stack the Swarm workers see).
        // Wrapped in a phase so the UI shows "Loading tools…" instead of a
        // silent stall when a user has many integrations and OAuth-token
        // resolution is slow. strict: an integration-tools failure must fail
        // the turn exactly as the old inline code did (SSE error via the
        // route's outer catch) instead of silently degrading.
        emitPhase(send, 'loading_tools');
        const _toolsT = Date.now();
        const { tools: builtTools, n8nOrgId } = await buildDirectChatToolStack({
            userId,
            session: req.session,
            isAdmin: req.session?.isAdmin,
            resolvedTier,
            strict: true,
            extraEnabledApps: skillApps.allowedApps,
        });
        let directChatTools = builtTools;
        // OneSpace Planner owns its cards. Deck is a different application.
        // Remove it before composing capability hints and lazy tool groups.
        if (require('../../../core/conversation/oneSpacePage.mts').plannerTurn(req)) {
            directChatTools = builtTools.filter(t => !t.function?.name?.startsWith('nextcloud_deck_'));
        }
        // First-pass tool names — the mid-turn skill-activation refresh diffs
        // against this so tools stripped or replaced after assembly can never
        // re-enter through a skill activation.
        const baseDirectToolNames = new Set(builtTools.map(t => t.function?.name).filter(Boolean));

        // MCP-server tools are integrations now — getIntegrationTools() inside
        // the builder already injected the entitled ones (gated by
        // effective.integration).

        directChatTools.push(require('../../../core/tools/imageCropTool.mts').CROP_IMAGE_TOOL);
        // list_images too, with or without an image model: it is how a picture the person attached gets the ref a
        // designed document or a template field takes (core/documents/chatFilesPrompt.mts names it). Read-only, own images.
        const { LIST_IMAGES_TOOL } = require('../../../core/tools/imageGenTool');
        if (!directChatTools.some(t => t.function?.name === LIST_IMAGES_TOOL.function.name)) directChatTools.push(LIST_IMAGES_TOOL);

        // ─── Built-in: set_reminder tool ────────────────────────────
        directChatTools.push({
            type: 'function',
            function: {
                name: 'set_reminder',
                description: 'Set a reminder for the user. Use this when the user asks to be reminded about something at a specific time. Returns confirmation with the reminder details. IMPORTANT: Use the timezone from the "Now:" line in the system prompt — do NOT use UTC/Z unless the user is in UTC.',
                parameters: {
                    type: 'object',
                    properties: {
                        title: { type: 'string', description: 'Short title for the reminder' },
                        message: { type: 'string', description: 'Optional detailed message for the reminder' },
                        remind_at: { type: 'string', description: 'ISO 8601 datetime string for when to remind. MUST include the user\'s timezone offset from the system prompt (e.g. "2026-03-09T15:00:00+01:00" for CET). Do NOT use "Z" unless the user is in UTC. Use the current date/time context to calculate the correct time.' },
                        repeat_interval: { type: 'string', enum: ['daily', 'weekly', 'monthly'], description: 'Optional repeat interval. Only set if user asks for recurring reminders.' },
                    },
                    required: ['title', 'remind_at'],
                },
            },
        });

        // ─── Built-in: set_ai_task tool ────────────────────────────
        directChatTools.push({
            type: 'function',
            function: {
                name: 'set_ai_task',
                description: 'Create a scheduled AI task that runs automatically at specified times. Use this when the user wants recurring AI-generated content like news summaries, reports, digests, or any automated information gathering. The task runs in the background using web search and delivers results as notifications. IMPORTANT: Write a detailed, specific prompt for the AI to execute. Use the timezone from the "Now:" line.',
                parameters: {
                    type: 'object',
                    properties: {
                        title: { type: 'string', description: 'Short descriptive title (e.g., "Weekly AI News Digest")' },
                        prompt: { type: 'string', description: 'Detailed instruction for the AI to execute each time. Be specific about what to search, summarize, or analyze. Example: "Search for the most important AI and machine learning news from the past week. Provide a summary of the top 5 developments with source links."' },
                        repeat_interval: { type: 'string', enum: ['daily', 'weekly', 'monthly'], description: 'How often to run the task. Use daily for morning digests, weekly for weekly summaries, monthly for monthly reports.' },
                        first_run_at: { type: 'string', description: 'ISO 8601 datetime for the first execution. MUST include timezone offset from system prompt. For "every Monday at 8 AM" → calculate next Monday at 08:00 in user\'s timezone.' },
                        model_tier: { type: 'string', enum: ['fast', 'thinking'], description: 'AI model quality tier. "fast" for simple lookups, "thinking" for analysis and in-depth work. Default: fast.' },
                    },
                    required: ['title', 'prompt', 'repeat_interval', 'first_run_at'],
                },
            },
        });


        // ─── Built-in: the person's own work (tasks, meetings), read only ─
        // Offered where the projects and meeting notes areas are open to them (projects/workTools.mts).
        const { offeredWorkTools } = require('../../../projects/workTools.mts');
        const orgId = req.session?.user?.organizationId || req.session?.user?.orgId || null;
        for (const tool of await offeredWorkTools({ userId, orgId, session: req.session, req })) {
            if (!directChatTools.find(t => t.function.name === tool.function.name)) directChatTools.push(tool);
        }

        // ─── Built-in: workspace tools ────────────────────────────────
        // Only inject notebook tools if the feature is enabled AND the user
        // actually has the use_notebooks permission. Without the permission
        // check, a user with no notebook access still received the tools and
        // could trigger a write that force-opened a panel they aren't entitled
        // to. This is the authoritative gate — if the tool isn't in
        // the toolset, the model cannot call it.
        const notebooksEnabled = (await configStore.getConfig('feature_notebooks_enabled')) !== false;
        const { hasCapability } = require('../../../core/entitlements/entitlements');
        const canUseNotebooks = notebooksEnabled
            && await hasCapability('notebooks', { userId, orgId: req.session?.user?.organizationId || req.session?.user?.orgId || null, session: req.session, req })
            && await hasPermission(userId, 'use_notebooks', req.session);
        if (canUseNotebooks) {
            for (const wsTool of WORKSPACE_TOOLS) {
                if (!directChatTools.find(t => t.function.name === wsTool.function.name)) {
                    directChatTools.push(wsTool);
                }
            }
        }

        // ─── Built-in: document tools ────────────────────────────────
        // Deliberately NOT behind the webpages beta. A rendered document is
        // the replacement for the old ```quote``` block every chat could emit,
        // so putting it behind a beta gate would take a capability away from
        // the people who already had it.
        for (const tool of DOCUMENT_TOOLS) {
            if (!directChatTools.find(t => t.function.name === tool.function.name)) {
                directChatTools.push(tool);
            }
        }

        // ─── Built-in: webpage builder tools (gated on webpages beta) ─
        let webpageBetaEnabled = false;
        try {
            const { userHasBetaFeature: userHasWebpagesBetaForBuilder } = require('../../../core/entitlements/betaFeatures');
            webpageBetaEnabled = await userHasWebpagesBetaForBuilder(userId, 'webpages', req.session);
            if (webpageBetaEnabled) {
                for (const tool of BUILDER_TOOLS) {
                    if (!directChatTools.find(t => t.function.name === tool.function.name)) {
                        directChatTools.push(tool);
                    }
                }
                // DB tools — the editor binds webpageId via the request URL, but
                // direct chat can target any webpage in the same turn, so we
                // require webpageId as an explicit arg on each call.
                for (const tool of WEBPAGE_DB_TOOLS) {
                    if (directChatTools.find(t => t.function.name === tool.function.name)) continue;
                    const params = tool.function.parameters || { type: 'object', properties: {}, required: [] };
                    const directTool = {
                        ...tool,
                        function: {
                            ...tool.function,
                            parameters: {
                                ...params,
                                properties: {
                                    webpageId: {
                                        type: 'string',
                                        description: 'The webpage ID returned by create_webpage (or referenced by the user).',
                                    },
                                    ...(params.properties || {}),
                                },
                                required: Array.from(new Set(['webpageId', ...(params.required || [])])),
                            },
                        },
                    };
                    directChatTools.push(directTool);
                }
                // No `propose_webpage_plan` in direct chat — the Approve/Reject
                // card lives in the Webpages editor's chat, not here. Without
                // that UI, planning would silently stall the conversation, so
                // we just go straight to create_webpage + webpage_file_write*.
                // Planning is preserved in /ai/chat/webpage/stream (editor) and
                // in the side-panel webpage chat which is routed there.
                log.info('[DirectChat] Webpage builder + db tools enabled for user');
            }
        } catch (builderErr) {
            log.warn('[DirectChat] Failed to check webpages beta for builder tools:', /** @type {Error} */ (builderErr).message);
        }

        // Filter out user-disabled media tools
        if (disabledMedia && typeof disabledMedia === 'object') {
            const disabledToolNames = new Set();
            if (disabledMedia.image) disabledToolNames.add('generate_image');
            if (disabledMedia.music) disabledToolNames.add('generate_music');
            if (disabledMedia.video) disabledToolNames.add('generate_video');
            if (disabledMedia.elevenlabs) {
                disabledToolNames.add('elevenlabs_music');
                disabledToolNames.add('elevenlabs_tts');
                disabledToolNames.add('elevenlabs_sfx');
            }
            if (disabledToolNames.size > 0) {
                directChatTools = directChatTools.filter(t => !disabledToolNames.has(t.function.name));
                log.info(`[DirectChat] Disabled media tools: ${[...disabledToolNames].join(', ')}`);
            }
        }

        // The composer's Image switch was off for this message: no image is made that the person did not switch on.
        const imageSwitchedOff = createImage === false && directChatTools.some(t => t.function.name === 'generate_image');
        if (imageSwitchedOff) directChatTools = directChatTools.filter(t => t.function.name !== 'generate_image');

        // The composer's Browse websites switch was off: no browser this turn.
        if (browseWebEnabled === false) directChatTools = directChatTools.filter(t => t.function.name !== 'browse_web');

        // Search the internet off means no internet: the browser goes with the search tools, whatever Browse says.
        if (webSearchEnabled === false) {
            directChatTools = withoutInternetTools(directChatTools);
            log.info('[DirectChat] Web search disabled by user');
        }

        // Filter out web search if org policy disables it on file uploads
        // Check both current attachments AND past messages in this conversation
        if (disableSearchOnUpload) {
            const hasCurrentAttachments = attachments && attachments.length > 0;
            // Check conversation history for past file uploads
            const hasHistoryAttachments = history && Array.isArray(history) && history.some(m => m.attachments && m.attachments.length > 0);
            if (hasCurrentAttachments || hasHistoryAttachments) {
                directChatTools = withoutInternetTools(directChatTools);
                log.info(`[DirectChat] Web search disabled — ${hasCurrentAttachments ? 'current files attached' : 'files in conversation history'} (org policy)`);
            }
        }

        // Incognito: no memory and no notebook tools (core/conversation/incognito.mts).
        // Before the disclosure split, so no lazy group can bring them back;
        // `baseDirectToolNames` keeps them out of a mid-turn skill refresh.
        directChatTools = withholdIncognitoTools(directChatTools, incognito);

        // ask_user: buttons or a small form for the person (core/conversation/askForm.mts), only where the client draws it.
        require('../../../core/conversation/askForm.mts').addAskFormTool(directChatTools, askFormUi === true);
        // show_ui and the widgets: an A2UI interface for the person (core/conversation/a2uiTool.mts), only where the
        // client draws it; the widgets alone on a tier the server keeps to them (A2UI_WIDGETS_ONLY_TIERS).
        require('../../../core/conversation/a2uiTool.mts').addA2uiTool(directChatTools, a2uiUi === true, { tier: resolvedTier });
        // show_visual: HTML and CSS in a sandboxed frame (core/conversation/a2uiVisual.mts), only when the organisation
        // switched rich visuals on and the turn is not on the fast tier; the same flag lets an MCP tool show its own View.
        const visual = require('../../../core/conversation/a2uiVisual.mts');
        const richVisuals = visual.addVisualTool(directChatTools, await visual.visualToolOffered({ a2uiUi: a2uiUi === true, tier: resolvedTier, orgId: userOrgForTiers }));

        emitPhaseEnd(send, 'loading_tools', Date.now() - _toolsT);

        // ─── Deterministic notebook-write gate ────────────────
        // Two failure modes are guarded here. (1) The notebook system prompt
        // steers Claude toward `notebook_write` when output looks long, and
        // Privacy Shield tokenisation makes a PDF answer look long — so a short
        // question like "what is in the file?" produced a tool-only response
        // the user read as "Error generating response". (2) Writes used to be
        // guarded by prompt text alone, so the model occasionally wrote to the
        // user's document unprompted.
        //
        // Both used to be handled by STRIPPING notebook_* from the turn's tool
        // list. Tools render before the system prompt, so a per-turn tool list
        // rebuilt the prompt cache on every intent flip. The tools now stay in
        // the list and the gate is enforced at dispatch
        // (directChat/toolExec.js) — same guarantee that an unrequested write
        // is impossible, stable prefix.
        const _hasAttachmentThisTurn = Array.isArray(attachments) && attachments.length > 0;
        const _notebookPanelOpen = notebookspaceContent !== undefined;
        const notebookWriteGate = evaluateNotebookWriteGate({
            message,
            hasAttachment: _hasAttachmentThisTurn,
            notebookPanelOpen: _notebookPanelOpen,
        });
        if (!notebookWriteGate.allowed) {
            log.info('[DirectChat] Notebook writes gated for this turn (tools still offered, dispatch will reject)');
        }

        // ─── Progressive tool disclosure ─────────────────────────────────
        // Swap heavy integration groups for a compact catalog + a `load_tools`
        // meta-tool; keep small/frequent tools (web search, KB, notebook,
        // built-ins, media, components) eager. Groups already activated on a
        // prior turn stay eager with full schemas. The model calls load_tools
        // mid-turn to pull a group on demand (see applyLoadTools below). Skipped
        // for light users and when the feature flag is off.
        let toolCatalogText = '';
        try {
            const disclosureOn = (await configStore.getConfig('feature_progressive_tool_disclosure')) !== false;
            if (disclosureOn && toolDisclosure.countLazyTools(directChatTools) >= toolDisclosure.MIN_TOOLS_FOR_DISCLOSURE) {
                const { eager, lazyByGroup } = toolDisclosure.partitionTools(directChatTools);
                disclosureLazyByGroup = lazyByGroup;
                const next = [...eager];
                for (const key of activatedToolGroups) {
                    const entry = lazyByGroup.get(key);
                    if (entry) for (const t of entry.tools) {
                        const tn = t.function?.name || t.name;
                        if (!next.find(x => (x.function?.name || x.name) === tn)) next.push(t);
                    }
                }
                next.push(toolDisclosure.loadToolsDefinition);
                directChatTools = next;
                toolCatalogText = toolDisclosure.buildToolCatalog(lazyByGroup, activatedToolGroups);
                log.info(`[DirectChat] Tool disclosure: ${eager.length} eager + ${lazyByGroup.size} lazy group(s), ${activatedToolGroups.size} pre-activated → ${directChatTools.length} tools sent`);
            }
        } catch (discErr) {
            log.warn('[DirectChat] Tool disclosure failed (sending full toolset):', /** @type {Error} */ (discErr).message);
        }
        // Incognito offers no notebook tools, so the prompt must not announce them either.
        return { imageSwitchedOff, toolDisclosure, activatedToolGroups, disclosureLazyByGroup, activatedLibrarySkillIds, skillApps, directChatTools, baseDirectToolNames, n8nOrgId, notebooksEnabled, canUseNotebooks: canUseNotebooks && !incognito, toolCatalogText, notebookWriteGate, richVisuals };
}

module.exports = { assembleToolStack };

/** @typedef {import('../../../core/agentRuntime/chatStream/turnState').ToolDef | import('../../../core/tools/toolDisclosure').DisclosableTool} DirectChatTool */
