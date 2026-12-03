/**
 * When the Flow tier starts its chat-local step pipeline (routes/ai/directChat/sessionSkillSetup.js).
 *
 * A conversation chosen for Flow starts by generating its own steps. When Auto picks Flow for one
 * message of a conversation that is already under way (a request in the middle of work on a file),
 * starting a pipeline there takes over a turn that needs a plain answer: the first step forces a
 * tool call and mutes the text, and a short answer can end as no answer at all. Auto therefore
 * never starts the pipeline mid-conversation, and never for a turn that works on a file: one that
 * carries an attachment or a selection in the file panel, or a conversation that holds a file the
 * file tools open (an upload, a version, a file the chat built). Such a turn goes straight to the
 * file tools. What still starts it: a person who chose Flow themselves, and Auto on the first
 * message of a conversation without files.
 */
export interface BootstrapInput {
    isStandardTier: boolean;
    /** Steps the conversation already has (from its row or the request). */
    sessionSkills: number;
    /** The tier came from Auto, not from the person. */
    autoSelected: boolean;
    /** The conversation has stored messages before this one. */
    hadEarlierMessages: boolean;
    /** This turn carries an attachment or a file-panel selection, or the conversation holds an Office file or PDF. */
    worksOnFile?: boolean;
}

export function shouldBootstrapSessionSkills(input: BootstrapInput): boolean {
    if (!input.isStandardTier || input.sessionSkills > 0) return false;
    return !(input.autoSelected && (input.hadEarlierMessages || input.worksOnFile === true));
}

/** Whether a turn works on a file: an attachment, a selection in the file panel, or an Office file or PDF the conversation holds. */
export function turnWorksOnFile(input: { attachments?: unknown; fileSelection?: unknown; hasOfficeFile?: boolean }): boolean {
    const attached = Array.isArray(input.attachments) && input.attachments.length > 0;
    return attached || !!input.fileSelection || input.hasOfficeFile === true;
}
