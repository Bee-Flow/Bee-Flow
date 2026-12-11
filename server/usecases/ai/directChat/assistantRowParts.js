// @typecheck strict
/**
 * Parts of the assistant row that finalizeRows.js builds: the session-skill snapshots, the chat's files as the answer
 * saw them and the cards the answer showed (ask_user, A2UI, an Investigate run), so a reload shows them again.
 */

/** @typedef {ReturnType<typeof import('../../../routes/ai/directChat/turnState').createTurnState>} Turn */

/**
 * Session-skill bootstrap header and the per-turn pipeline snapshot.
 * @param {Record<string, unknown>} assistantSave
 * @param {Pick<Turn, 'bootstrappedSessionSkills' | 'sessionSkills' | 'activatedSessionSkillIds' | 'completedSessionSkillIds' | 'sessionSkillsCompletions'>} p
 */
function attachSessionSkills(assistantSave, { bootstrappedSessionSkills, sessionSkills, activatedSessionSkillIds, completedSessionSkillIds, sessionSkillsCompletions }) {
    // Record the bootstrap so the UI can render a "Created N chat-local
    // skills" header above this assistant reply when reloaded.
    if (bootstrappedSessionSkills && Array.isArray(sessionSkills) && sessionSkills.length > 0) {
        assistantSave.sessionSkillsBootstrap = {
            state: 'done',
            skills: sessionSkills.map(s => ({
                id: s.id,
                name: s.name,
                description: s.description || '',
                icon: s.icon || '🧩',
            })),
        };
    }
    // Per-turn pipeline snapshot: reloaded conversations replay the timeline
    // per assistant message instead of every old turn snapping to the final
    // activation state (chip states and the "✓ Step N — summary" rows).
    if (Array.isArray(sessionSkills) && sessionSkills.length > 0) {
        assistantSave.sessionSkillsSnapshot = {
            activatedSkillIds: Array.isArray(activatedSessionSkillIds) ? [...activatedSessionSkillIds] : [],
            completedSkillIds: Array.isArray(completedSessionSkillIds) ? [...completedSessionSkillIds] : [],
            completions: Array.isArray(sessionSkillsCompletions) ? [...sessionSkillsCompletions] : [],
        };
    }
}

/**
 * The chat's files as this answer saw them (core/documents/chatSources.mts),
 * so the "Based on" line and the notice about a file whose text is gone
 * survive a reload. Names and states only.
 * @param {Record<string, unknown>} assistantSave
 * @param {Turn['chatSources'] | undefined} chatSources
 * @param {unknown} turnFiles
 */
function attachChatSources(assistantSave, chatSources, turnFiles) {
    const { basedOnNames } = require('../../../core/documents/chatSources.mts');
    const basedOn = basedOnNames(chatSources, turnFiles);
    if (basedOn.length > 0) assistantSave.basedOn = basedOn;
    if (Array.isArray(chatSources) && chatSources.length > 0) assistantSave.chatSources = chatSources;
}

/**
 * The cards this answer showed, stored so a reload shows them again.
 * @param {Record<string, unknown>} assistantSave
 * @param {Turn} t
 */
function attachShownCards(assistantSave, t) {
    // The ask_user card this answer showed (core/conversation/askForm.mts).
    if (t.askForm) assistantSave.askForm = t.askForm;
    // The A2UI messages this answer showed, in order: later turns rebuild the surfaces from them (core/conversation/a2uiTool.mts).
    if (t.a2uiShown?.length) assistantSave.a2ui = t.a2uiShown;
    // The investigation behind an Investigate answer (usecases/ai/directChat/research/), stored tokenised like the text.
    if (t.research?.snapshot?.state === 'done') assistantSave.swarm = t.research.snapshot;
}

module.exports = { attachSessionSkills, attachChatSources, attachShownCards };
