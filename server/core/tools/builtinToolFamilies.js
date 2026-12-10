// @typecheck
/**
 * Core's own tool families: the tools that are Bee Flow itself rather than a
 * third-party integration (skills, media generation, reminders, Cowork,
 * datatables). Registered when the dispatcher loads; the integration families
 * register from integrations/toolFamilies.js.
 *
 * The `order` values interleave with the integration families' and reproduce
 * the sequence of the dispatcher's former if-chain (see toolFamilyRegistry.js).
 * The executors below are lazily required, as they were in that chain: some of
 * them sit in import cycles with the chat runtime.
 */

const { registerToolFamily } = require('./toolFamilyRegistry');
const configStore = require('../../stores/configStore');

function sessionSkillRuntime() {
    return require('./sessionSkillRuntime');
}

/** An SSE sender that tolerates a context without one. */
function relay(send) {
    return (type, data) => {
        if (send) send(type, data);
    };
}

// ─── Skill Activation (dynamic skill loading) ──────────────────
async function executeActivateSkillTool(toolName, toolArgs, context) {
    const { executeActivateSkill } = require('./skillInjection');
    // agentId/conversationId attribute the skill_activations row this path
    // records with source 'activate_skill' — without them the activation
    // belongs to no agent and no conversation.
    return await executeActivateSkill({
        args: toolArgs,
        orgId: context.orgId,
        userId: context.userId,
        onSkillsActivated: context.onSkillsActivated,
        agentId: context.agentId || null,
        conversationId: context.conversationId || null,
        // Who starts an automation-linked skill (handoff 5 caller trace).
        callerAgentId: context.callerAgentId || context.agentId || null,
        runScope: context.runScope || null,
        // A run started by a received e-mail loads a skill's text, never runs its automation.
        runAutomations: !context.mailTrigger,
    });
}

// ─── Cowork review request (a Cowork run asks its owner to decide) ──
// Only works with the run context the tool round hands over (`context.coworkRun`):
// it writes the request onto it, and the run closes as needs_review.
async function executeCoworkReview(toolName, toolArgs, context) {
    const { executeReviewTool } = require('../cowork/reviewTool.mts');
    return await executeReviewTool(toolName, toolArgs, context);
}

// ─── ask_user (buttons or a small form for the person; core/conversation/askForm.mts) ──
function executeAskFormTool(toolName, toolArgs) {
    return require('../conversation/askForm.mts').executeAskForm(toolName, toolArgs);
}

// ─── show_ui (an A2UI interface for the person; core/conversation/a2uiTool.mts) ──
function executeShowUiTool(toolName, toolArgs, context) {
    const a2uiTool = require('../conversation/a2uiTool.mts');
    return toolName === 'show_ui' ? a2uiTool.executeShowUi(toolName, toolArgs, context) : a2uiTool.executeWidgetTool(toolName, toolArgs, context);
}

// ─── show_visual (HTML and CSS in a sandboxed frame; core/conversation/a2uiVisual.mts) ──
function executeShowVisualTool(toolName, toolArgs, context) {
    return require('../conversation/a2uiVisual.mts').executeShowVisual(toolName, toolArgs, context);
}

// ─── Cowork outcome (the AI of a Cowork run gives its own verdict) ──
// Writes the verdict onto the run context; only a Cowork run has one (core/cowork/outcomeTool.mts).
async function executeCoworkOutcome(_toolName, toolArgs, context) {
    const { isRunActivity } = require('../cowork/runActivity.mts');
    const run = context?.coworkRun;
    return require('../cowork/outcomeTool.mts').executeOutcomeTool(toolArgs, isRunActivity(run) ? run : null);
}

// ─── Session Skill Runtime (direct-chat local skills) ──────────
function isSessionSkillTool(toolName) {
    const rt = sessionSkillRuntime();
    return toolName === rt.ACTIVATE_SESSION_SKILL_TOOL_NAME
        || toolName === rt.COMPLETE_SESSION_SKILL_TOOL_NAME
        || toolName === rt.PUBLISH_SESSION_SKILL_TOOL_NAME;
}

async function executeSessionSkillTool(toolName, toolArgs, context) {
    const rt = sessionSkillRuntime();
    const sessionSkills = context.sessionSkills || [];
    if (toolName === rt.ACTIVATE_SESSION_SKILL_TOOL_NAME) {
        return await rt.executeActivateSessionSkill({
            args: toolArgs,
            sessionSkills,
            activatedSkillIds: context.activatedSessionSkillIds || [],
            completedSkillIds: context.completedSessionSkillIds || [],
        });
    }
    if (toolName === rt.COMPLETE_SESSION_SKILL_TOOL_NAME) {
        return await rt.executeCompleteSessionSkill({
            args: toolArgs,
            sessionSkills,
            activatedSessionSkillIds: context.activatedSessionSkillIds || [],
            completedSessionSkillIds: context.completedSessionSkillIds || [],
            roundsInCurrentStep: typeof context.roundsInCurrentStep === 'number' ? context.roundsInCurrentStep : null,
        });
    }
    return await rt.executePublishSessionSkill({
        args: toolArgs,
        sessionSkills,
        orgId: context.orgId,
        userId: context.userId,
    });
}

// ─── Image Generation ──────────────────────────────────────────
// Each image goes to the client ONCE (the tool's own `image` event, with where
// it is stored and its reference); onImageGenerated only keeps it for the
// answer that is saved, it never sends it again.
async function withImageOutput(context, execute) {
    const { send, onImageGenerated } = context;
    const onViewImage = context.agentId ? null : context.onViewImage;
    const previews = [];
    const result = await execute((type, data) => {
        if (send) send(type, data);
        if (type !== 'image' || !data?.data) return;
        const { data: base64, mimeType, url, ref, filename } = data;
        onImageGenerated?.({ data: base64, mimeType: mimeType || null, ...(url ? { url } : {}), ...(ref ? { ref } : {}), ...(filename ? { filename } : {}) });
        if (onViewImage) previews.push({ base64, mimeType, label: filename || ref || url || `New image ${previews.length + 1}` });
    });
    const inspected = await showOutputPreviews(previews, onViewImage);
    if (!context.agentId && result && !result.error) {
        result.visualReview = inspected
            ? 'Inspect every new image attached to the latest message before replying. Check subject placement and framing.'
            : 'No visual preview was available to this model. Do not claim to have inspected the result.';
    }
    return result;
}

async function showOutputPreviews(previews, onViewImage) {
    if (!previews.length) return false;
    const { imageReviewUrl } = require('../media/imageReview.mts');
    const { inlineCropSource } = require('../media/imageCrop.mts');
    let allShown = true;
    for (const { base64, mimeType, label } of previews) {
        try {
            const url = await imageReviewUrl(inlineCropSource(`data:${mimeType || 'image/png'};base64,${base64}`));
            onViewImage({ type: 'image_url', image_url: { url, detail: 'auto' } }, `New output to inspect: ${label}`);
        } catch (e) {
            require('../../utils/bestEffort').bestEffort('chat:output-image-review', e);
            allShown = false;
        }
    }
    return allShown;
}

async function executeGenerateImage(toolName, toolArgs, context) {
    const { executeImageGenTool } = require('./imageGenTool');
    return withImageOutput(context, (send) => executeImageGenTool(toolArgs, send, context.req, context));
}

async function executeCropImageTool(toolName, toolArgs, context) {
    const { executeCropImage } = require('./imageCropTool.mts');
    return withImageOutput(context, (send) => executeCropImage(toolArgs, send, context));
}

// ─── Images to reuse (list_images) ─────────────────────────────
async function executeListImagesTool(toolName, toolArgs, context) {
    const { executeListImages } = require('./imageGenTool');
    return await executeListImages(toolArgs, context);
}

// ─── Video Generation ──────────────────────────────────────────
async function executeGenerateVideo(toolName, toolArgs, context) {
    const { executeVideoGenTool } = require('./videoGenTool');
    return await executeVideoGenTool(toolArgs, relay(context.send), context.req, context.nanoBananaSettings, context);
}

// ─── ElevenLabs Tools (Music, TTS, SFX) ────────────────────────
async function executeElevenLabs(toolName, toolArgs, context) {
    const { runElevenLabsTool } = require('./elevenLabsTools');
    // `caller: context` so the usage row names the agent and conversation
    // behind the call (mediaUsage.js reads userId, orgId, agentId,
    // agentName and conversationId off it), not a generic direct chat.
    return await runElevenLabsTool({ toolName, toolArgs, send: relay(context.send), req: context.req, nanoBananaSettings: context.nanoBananaSettings, caller: context });
}

// ─── Reminder Tool ─────────────────────────────────────────────
async function executeSetReminder(toolName, toolArgs, context) {
    const reminderStore = require('../../stores/reminderStore');
    const { userId } = context;
    if (!userId) return { error: 'Not authenticated' };
    if (!toolArgs.title) return { error: 'Title is required' };
    if (!toolArgs.remind_at) return { error: 'remind_at is required' };
    try {
        const reminder = await reminderStore.createReminder({
            userId,
            title: toolArgs.title,
            message: toolArgs.message || '',
            remindAt: toolArgs.remind_at,
            repeatInterval: toolArgs.repeat_interval || null,
        });
        return { success: true, reminder_id: reminder.id, title: reminder.title, remind_at: reminder.remindAt, repeat_interval: reminder.repeatInterval || 'none' };
    } catch (err) {
        return { error: `Failed to create reminder: ${err.message}` };
    }
}

// ─── Cowork Tool ───────────────────────────────────────────────
// Writes to cowork_schedules, not ai_tasks. The plain prompt tasks this
// used to create were migrated into Cowork and that table no longer has a
// UI, so anything landing there would be invisible and unmanageable. The
// tool name stays `set_ai_task`: it is in every model's tool schema and in
// saved agent configs, and renaming it would silently drop the capability
// from existing agents.
async function executeSetAiTask(toolName, toolArgs, context) {
    const coworkStore = require('../../stores/coworkStore');
    const { userId } = context;
    if (!userId) return { error: 'Not authenticated' };
    if (!toolArgs.title) return { error: 'Title is required' };
    if (!toolArgs.prompt) return { error: 'Prompt is required' };
    if (!toolArgs.first_run_at) return { error: 'first_run_at is required' };
    try {
        // Same ceiling as the /api/cowork route — one budget for "how much
        // unattended work may a user queue", however it got queued.
        const maxTasks = (await configStore.getConfig('ai_tasks_max_per_user')) || 10;
        const currentCount = await coworkStore.getScheduleCount(userId);
        if (currentCount >= maxTasks) {
            return { error: `Maximum number of cowork items reached (${maxTasks}). The user needs to delete or pause an existing one first.` };
        }
        // createSchedule's optional fields (toolsEnabled, agentId, ...) are not declared optional.
        const task = await coworkStore.createSchedule(/** @type {Parameters<typeof coworkStore.createSchedule>[0]} */ ({
            userId,
            title: toolArgs.title,
            prompt: toolArgs.prompt,
            repeatInterval: toolArgs.repeat_interval || null,
            nextRunAt: toolArgs.first_run_at,
            modelTier: toolArgs.model_tier || 'fast',
            timezone: context?.timezone || 'UTC',
        }));
        return {
            success: true,
            task_id: task.id,
            title: task.title,
            next_run: task.nextRunAt,
            repeat: task.repeatInterval || 'one-time',
            model_tier: task.modelTier,
        };
    } catch (err) {
        return { error: `Failed to create cowork item: ${err.message}` };
    }
}

// ─── Datatable as knowledge (read-only, live, as the asker) ────
// `context.askerUserId`, NOT `context.userId`. That one is the INTEGRATION
// identity: callers overwrite it with an acting operator
// (`userAuth.integrationUserId`, which the Support inbox sets) or with a
// lent connection's owner, so that per-user OAuth tokens resolve. Right
// for a token, wrong for a row: keyed on it, this tool would read a table
// as the operator while the person who asked watches the answer.
// There is no fallback to `userId` on purpose — a caller that does not say
// who is asking gets a refusal, which is the narrow reading of "I could
// not tell". `agentId` is load-bearing too: the grants come off that
// agent's published config. An automation AI step names its agent as
// `tableGrantAgentId` instead, so agentId's other effects stay off there.
async function executeDatatable(toolName, toolArgs, context) {
    const { executeDatatableTool } = require('./datatableTools');
    return await executeDatatableTool(toolName, toolArgs, {
        userId: context.askerUserId, agentId: context.agentId || context.tableGrantAgentId,
    });
}

// ─── read_file / view_image (an earlier file of this conversation) ────
// The chat turn hands over the files of its own conversation as
// `context.chatFiles` (core/documents/chatFiles.mts); without them there is
// nothing to read. view_image puts the picture on the turn's own messages
// through `context.onViewImage`. read_attachment is read_file's earlier name.
/**
 * Whether view_image names a picture from Documents among the chat's files.
 * @param {{ name?: unknown } | null | undefined} toolArgs
 * @param {{ chatFiles?: import('../documents/chatFiles.mts').ChatFile[] } | null | undefined} context
 */
function isLibraryPicture(toolArgs, context) {
    const { findFile } = require('../documents/chatFiles.mts');
    const file = typeof toolArgs?.name === 'string' ? findFile(context?.chatFiles || [], toolArgs.name) : null;
    return !!file && file.kind === 'image' && require('../documents/libraryFileSource.mts').isLibraryFileKey(file.storageKey);
}

/**
 * view_image. An image asset, and a picture from Documents (its sealed version opened for this turn, never signed
 * into a link; for the person who asked), are read as bytes; any other file of the chat is signed.
 * @param {{ name?: unknown } | null | undefined} toolArgs
 * @param {{ chatFiles?: import('../documents/chatFiles.mts').ChatFile[], userId?: string | null, askerUserId?: string | null, onViewImage?: ((part: import('../documents/chatFiles.mts').ImagePart, name: string) => void) | null } | null | undefined} context
 */
function executeViewImageTool(toolArgs, context) {
    const { executeViewImage } = require('../documents/chatFiles.mts');
    if (typeof toolArgs?.name === 'string' && toolArgs.name.trim().startsWith('asset:img_')) {
        return require('./imageCropTool.mts').viewChatImage(toolArgs, context);
    }
    if (isLibraryPicture(toolArgs, context)) {
        return require('./imageCropTool.mts').viewChatImage(toolArgs, { ...context, userId: context?.askerUserId ?? context?.userId ?? null });
    }
    return executeViewImage(toolArgs, context?.chatFiles || [], { onViewImage: context?.onViewImage || null });
}

async function executeChatFileTool(toolName, toolArgs, context) {
    const { VIEW_IMAGE_TOOL_NAME } = require('../documents/chatFiles.mts');
    if (toolName === VIEW_IMAGE_TOOL_NAME) return executeViewImageTool(toolArgs, context);
    const { executeReadFile } = require('../documents/chatFileRead.mts');
    const { libraryVersionsOf } = require('../documents/libraryFileSource.mts');
    // This turn's new versions of Documents files are read too: a file changed a moment ago reads as it is now.
    const files = [...(context?.chatFiles || []), ...libraryVersionsOf(context?.officeFiles?.versions)];
    // A file from Documents opens for the person who asked (an agent's lent identity decides no access).
    return await executeReadFile(toolArgs, files, { userId: context?.askerUserId ?? context?.userId ?? null });
}

// ─── view_file_pages / extract_file_images (pages and pictures of a file of this conversation) ────
// Page pictures with the Privacy Shield's covers (./viewFilePagesTool.mts), pictures kept as
// assets (./extractFileImagesTool.mts). Both read `context.chatFiles` / `context.officeFiles`.
async function executeFilePictureTool(toolName, toolArgs, context) {
    if (toolName === 'extract_file_images') return require('./extractFileImagesTool.mts').executeExtractFileImages(toolArgs, context || {});
    return require('./viewFilePagesTool.mts').executeViewFilePages(toolArgs, context || {});
}

const BUILTIN_TOOL_FAMILIES = [
    { name: 'activate_skill', order: 10, isTool: n => n === require('./skillInjection').ACTIVATE_SKILL_TOOL_NAME, execute: executeActivateSkillTool },
    { name: 'cowork_review', order: 15, isTool: n => n === 'cowork_request_review', execute: executeCoworkReview },
    { name: 'cowork_outcome', order: 16, isTool: n => n === 'cowork_report_outcome', execute: executeCoworkOutcome },
    { name: 'ask_form', order: 17, isTool: n => n === 'ask_user', execute: executeAskFormTool },
    { name: 'a2ui', order: 18, isTool: n => require('../conversation/a2uiTool.mts').isA2uiToolName(n), execute: executeShowUiTool },
    { name: 'a2ui_visual', order: 19, isTool: n => n === 'show_visual', execute: executeShowVisualTool },
    { name: 'session_skills', order: 20, isTool: isSessionSkillTool, execute: executeSessionSkillTool },
    { name: 'generate_image', order: 30, isTool: n => n === 'generate_image', execute: executeGenerateImage },
    { name: 'list_images', order: 31, isTool: n => n === 'list_images', execute: executeListImagesTool },
    { name: 'crop_image', order: 32, isTool: n => n === 'crop_image', execute: executeCropImageTool },
    { name: 'generate_video', order: 60, isTool: n => n === 'generate_video', execute: executeGenerateVideo },
    { name: 'elevenlabs', order: 70, isTool: n => require('./elevenLabsTools').isElevenLabsTool(n), execute: executeElevenLabs },
    { name: 'set_reminder', order: 400, isTool: n => n === 'set_reminder', execute: executeSetReminder },
    { name: 'set_ai_task', order: 410, isTool: n => n === 'set_ai_task', execute: executeSetAiTask },
    { name: 'chat_files', order: 415, isTool: n => require('../documents/chatFiles.mts').CHAT_FILE_TOOL_NAMES.has(n), execute: executeChatFileTool },
    { name: 'file_pictures', order: 416, isTool: n => n === 'view_file_pages' || n === 'extract_file_images', execute: executeFilePictureTool },
    { name: 'datatable', order: 460, isTool: n => require('./datatableTools').isDatatableTool(n), execute: executeDatatable },
];

function registerBuiltinToolFamilies() {
    for (const family of BUILTIN_TOOL_FAMILIES) registerToolFamily(family);
}

module.exports = { BUILTIN_TOOL_FAMILIES, registerBuiltinToolFamilies };

/** @typedef {import('./toolFamilyRegistry').ToolContext} ToolContext */
