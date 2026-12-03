/**
 * incognitoFile.mts: a file a tool builds in an incognito chat (core/conversation/incognito.mts), handed to the
 * browser and nowhere else.
 *
 * An incognito chat stores nothing of itself, and a file it builds is no exception: no object in storage, no copy
 * in Documents, no row. The tool sends the bytes to the browser tab in the `file` event, as a `data:` address on
 * the card; the tab turns it into a download for as long as the page is open
 * (agent-hub useChatEngine/sse/handlers/answerParts.ts). This is how an incognito chat already shows a generated
 * image (core/tools/imageGenTool.js): sent once, never stored.
 *
 * The tool result the model reads carries no `file` card and no address, only a sentence that the card is shown,
 * so the bytes never reach the model and the turn's side channels record nothing.
 */

export type Send = (event: string, data: Record<string, unknown>) => void;

export interface IncognitoCard {
    kind: string;
    name: string;
    source: string;
    [key: string]: unknown;
}

/** A file's bytes as the `data:` address the card carries. */
export function dataUrlOf(buffer: Buffer, contentType: string): string {
    return `data:${contentType || 'application/octet-stream'};base64,${buffer.toString('base64')}`;
}

/**
 * Send a built file to the browser as a card with its bytes. Answers false when the turn has no stream to send
 * it on (the caller then says the file could not be handed over).
 */
export function sendIncognitoFile(send: unknown, card: IncognitoCard, buffer: Buffer, contentType: string): boolean {
    if (typeof send !== 'function') return false;
    (send as Send)('file', { ...card, mimeType: contentType, size: buffer.length, url: dataUrlOf(buffer, contentType) });
    return true;
}

/** What the model is told about a file it built in an incognito chat. */
export function incognitoFileMessage(noun: string, title: string, sent: boolean): string {
    if (!sent) return `${noun} "${title}" was built, but this incognito chat has no way to hand it over and stores nothing, so it is not available. Tell the user.`;
    return `${noun} "${title}" built. This incognito chat stores nothing: the file is in the card under the reply, with Download, for as long as this chat stays open. Write no link.`;
}
