/**
 * What a file card in a chat answer says it stored, for the files of a conversation (./chatFiles.mts):
 *
 *   officeOfCard(card)   the card's `officeOf`; for a card of a file built before cards named their version (only a
 *                        name and a download address), version 1 of that name, as the file list of Documents reads it
 *                        (agent-hub components/chat/sideFile/fileVersions.ts plainCardVersion). Only a Word, Excel or
 *                        PowerPoint file or a PDF: what office_inspect / office_edit and Documents' Edit open.
 */
import type { OfficeOfLike } from './chatFileVersionFacts.mts';
import { isOfficeCandidateName } from './officeFileRef.mts';

const STORAGE_FILE = '/api/storage/file/';

/** The storage key of a card's download address ("/api/storage/file/users/u/documents/x.pptx?v=1"), or null. */
function storageKeyOfUrl(url: unknown): string | null {
    if (typeof url !== 'string' || !url.startsWith(STORAGE_FILE)) return null;
    try {
        return (url.slice(STORAGE_FILE.length).split('?')[0] as string).split('/').map(decodeURIComponent).join('/') || null;
    } catch {
        return null;
    }
}

export interface CardLike { officeOf?: OfficeOfLike | null; source?: unknown; name?: unknown; url?: unknown }

/** What a card says it stored (see the top of this file), or null. */
export function officeOfCard(card: CardLike): OfficeOfLike | null {
    if (card.officeOf) return card.officeOf;
    const key = isOfficeCandidateName(card.name) ? storageKeyOfUrl(card.url) : null;
    return key ? { name: card.name as string, version: 1, storageKey: key } : null;
}
