// A file still in the composer, opened in the panel beside the chat from its chip. The composer holds it as a data
// URL; the panel gets its bytes as a Blob. Where no chat shell takes it (a composer outside the chat), a PDF opens
// in a new tab instead; another file stays where it is.
import { isPreviewableName } from './fileVersions';
import { openFileBeside } from './sideFileEvents';

/** The bytes of a `data:<type>;base64,<…>` address, or null when it is not one. */
export function blobOfDataUrl(dataUrl: string | undefined | null): Blob | null {
    if (!dataUrl || !dataUrl.startsWith('data:')) return null;
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const head = dataUrl.slice(5, comma);
    const type = head.split(';')[0] || 'application/octet-stream';
    const body = dataUrl.slice(comma + 1);
    try {
        if (!head.endsWith(';base64')) return new Blob([decodeURIComponent(body)], { type });
        const text = atob(body);
        const bytes = new Uint8Array(text.length);
        for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
        return new Blob([bytes], { type });
    } catch {
        return null;
    }
}

/** Whether a chip in the composer can open its file in the panel. */
export const canOpenComposerFile = (att: { name?: string; content?: string }): boolean => (
    isPreviewableName(att.name) && typeof att.content === 'string' && att.content.startsWith('data:')
);

/** Open a file from the composer beside the chat. True when it opened somewhere. */
export function openComposerFile(att: { name?: string; content?: string }): boolean {
    if (!canOpenComposerFile(att)) return false;
    const blob = blobOfDataUrl(att.content);
    if (!blob) return false;
    const name = att.name as string;
    if (openFileBeside({ name, local: blob })) return true;
    if (!name.toLowerCase().endsWith('.pdf') || typeof URL.createObjectURL !== 'function') return false;
    window.open(URL.createObjectURL(blob), '_blank', 'noopener');
    return true;
}
