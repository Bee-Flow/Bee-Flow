/**
 * Page pictures on this turn's prompt. Each picture follows a text part that names it:
 * "[view_file_pages: <file> page N (version V)]" (../../../usecases/ai/directChat/roundPictures.mts puts it in
 * the view_file_pages result itself, or on the latest user message for a model that takes no pictures in a
 * tool result), or "[view_image: <file> page N]" where a runtime adds pictures to the latest user message
 * (../chatFilesPrompt.mts addImageToLatestUserMessage).
 *
 *   pagePictureLabel(file, pages, version)   what names a picture ("Deck.pptx page 2 (version 3)"); the text
 *                                            part before it is that in brackets after the tool's name
 *   collapseEarlierPagePictures(messages, name)
 *       after a new version of that file was stored, those pictures show the version before: each label and
 *       the picture after it become one line, in user messages and in tool results alike. Slots get new
 *       objects; stored rows are never changed.
 */

const PREFIXES: readonly string[] = ['[view_file_pages: ', '[view_image: '];

interface Part { type?: unknown; text?: unknown }
interface Msg { role?: unknown; content?: unknown }

/** "Deck.pptx page 2 (version 3)", "Deck.pptx pages 1, 2 (version 3)". */
export function pagePictureLabel(file: string, pages: readonly number[], version: number): string {
    const where = pages.length > 1 ? `pages ${pages.join(', ')}` : `page ${pages[0]}`;
    return `${file} ${where} (version ${version})`;
}

function isPagePictureLabel(part: Part, name: string): boolean {
    if (part?.type !== 'text' || typeof part.text !== 'string') return false;
    const text = part.text.toLowerCase();
    return PREFIXES.some((prefix) => text.startsWith(`${prefix}${name.toLowerCase()} page`));
}

const earlierNote = (name: string): Part => ({ type: 'text', text: `[Earlier: pages of ${name} were shown here. The file has changed since; call view_file_pages again if you need to see it.]` });

/** The parts with the pictures of `name` collapsed, and how many; null when none was there. */
function collapsedParts(parts: readonly Part[], name: string): { kept: Part[]; collapsed: number } | null {
    const kept: Part[] = [];
    let collapsed = 0;
    for (let k = 0; k < parts.length; k += 1) {
        const part = parts[k] as Part;
        if (isPagePictureLabel(part, name) && (parts[k + 1] as Part | undefined)?.type === 'image_url') {
            kept.push(earlierNote(name));
            k += 1;
            collapsed += 1;
            continue;
        }
        kept.push(part);
    }
    return collapsed ? { kept, collapsed } : null;
}

/** Collapse the page pictures of `name` in `messages` (user messages and tool results); how many were collapsed. */
export function collapseEarlierPagePictures(messages: unknown[], name: string): number {
    let collapsed = 0;
    for (let i = 0; i < messages.length; i += 1) {
        const msg = messages[i] as Msg | null;
        if (!msg || (msg.role !== 'user' && msg.role !== 'tool') || !Array.isArray(msg.content)) continue;
        const done = collapsedParts(msg.content as Part[], name);
        if (!done) continue;
        messages[i] = { ...msg, content: done.kept };
        collapsed += done.collapsed;
    }
    return collapsed;
}
