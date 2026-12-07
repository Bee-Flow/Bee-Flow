/**
 * The persona's hand-off line. personaPrompt.renderSystemPrompt writes it into the stored prompt; at run time only
 * that stored prompt exists (no persona), and some runs withhold the hand-off action (a public embed visitor, an
 * unattended run that drops actions needing confirmation). contextSections reads the action's name back from the
 * prompt to notice that. One template for both, so they cannot drift.
 */

/** The longest hand-off action name the line carries. */
export const HANDOFF_LABEL_MAX = 120;

const LEAD = 'When you cannot answer a question yourself, hand it over with the "';
const LABEL_END = '" action';

/** The line for a verified hand-off action: it never promises more than the action does. */
export function handoffLine(label: string): string {
    return `${LEAD}${label}${LABEL_END} instead of guessing, and tell the user only after that action has run. `
        + `If the "${label}" action is not among your tools in this conversation, say plainly that you cannot answer `
        + 'this here and never say you handed the question over.';
}

/**
 * The hand-off action a rendered prompt names, or null. Plain string search: the line is ours. It also reads a
 * prompt stored before the line got its second sentence, which starts the same way.
 */
export function handoffLabelOf(systemPrompt: unknown): string | null {
    const text = typeof systemPrompt === 'string' ? systemPrompt : '';
    const at = text.indexOf(LEAD);
    if (at < 0) return null;
    const start = at + LEAD.length;
    const end = text.indexOf(LABEL_END, start);
    if (end <= start || end - start > HANDOFF_LABEL_MAX) return null;
    return text.slice(start, end);
}
