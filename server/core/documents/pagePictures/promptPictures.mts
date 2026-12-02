/**
 * Page pictures on this turn's prompt. view_file_pages adds each picture to the latest user
 * message after a text part "[view_image: <file> page N]" (../chatFilesPrompt.mts
 * addImageToLatestUserMessage). After office_edit stored a new version of that file, those
 * pictures show the version before: collapseEarlierPagePictures replaces each such text part and
 * the picture after it with one line. Slots get new objects; stored rows are never changed.
 */

const PREFIX = '[view_image: ';

interface Part { type?: unknown; text?: unknown }
interface Msg { role?: unknown; content?: unknown }

function isPagePictureLabel(part: Part, name: string): boolean {
    if (part?.type !== 'text' || typeof part.text !== 'string') return false;
    const text = part.text.toLowerCase();
    const head = `${PREFIX}${name.toLowerCase()} page`;
    return text.startsWith(head);
}

/** Collapse the page pictures of `name` in `messages`; how many were collapsed. */
export function collapseEarlierPagePictures(messages: unknown[], name: string): number {
    let collapsed = 0;
    for (let i = 0; i < messages.length; i += 1) {
        const msg = messages[i] as Msg | null;
        if (!msg || msg.role !== 'user' || !Array.isArray(msg.content)) continue;
        const parts = msg.content as Part[];
        const kept: unknown[] = [];
        let changed = false;
        for (let k = 0; k < parts.length; k += 1) {
            const part = parts[k] as Part;
            if (isPagePictureLabel(part, name) && (parts[k + 1] as Part | undefined)?.type === 'image_url') {
                kept.push({ type: 'text', text: `[Earlier: pages of ${name} were shown here. The file has changed since; call view_file_pages again if you need to see it.]` });
                k += 1;
                collapsed += 1;
                changed = true;
                continue;
            }
            kept.push(part);
        }
        if (changed) messages[i] = { ...msg, content: kept };
    }
    return collapsed;
}
