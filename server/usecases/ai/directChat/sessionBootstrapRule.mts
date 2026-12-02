/**
 * When the Flow tier starts its chat-local step pipeline (routes/ai/directChat/sessionSkillSetup.js).
 *
 * A conversation chosen for Flow starts by generating its own steps. When Auto picks Flow for one
 * message of a conversation that is already under way (a request in the middle of work on a file),
 * starting a pipeline there takes over a turn that needs a plain answer: the first step forces a
 * tool call and mutes the text, and a short answer can end as no answer at all. Auto therefore
 * never starts the pipeline mid-conversation; a person who chose Flow themselves still gets it.
 */
export interface BootstrapInput {
    isStandardTier: boolean;
    /** Steps the conversation already has (from its row or the request). */
    sessionSkills: number;
    /** The tier came from Auto, not from the person. */
    autoSelected: boolean;
    /** The conversation has stored messages before this one. */
    hadEarlierMessages: boolean;
}

export function shouldBootstrapSessionSkills(input: BootstrapInput): boolean {
    if (!input.isStandardTier || input.sessionSkills > 0) return false;
    return !(input.autoSelected && input.hadEarlierMessages);
}
