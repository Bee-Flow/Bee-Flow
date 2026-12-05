/**
 * The template a person picked in the composer rides in their message as a
 * last `[template:<id>]` line, which the assistant reads and the person does
 * not (the web's components/chat/templatePick.ts, pinned by
 * templatePick.lockstep.test.ts).
 */

const PREFIX = '[template:';

/** The message as the person should see it: without a trailing marker line. */
export function withoutTemplatePick(text: string): string {
    const end = text.trimEnd();
    const lineStart = end.lastIndexOf('\n') + 1;
    const last = end.slice(lineStart);
    if (!last.startsWith(PREFIX) || !last.endsWith(']')) return text;
    return end.slice(0, lineStart).trimEnd();
}
