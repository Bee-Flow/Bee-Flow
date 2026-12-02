// The versions of a person's file in a chat, as the messages carry them: the upload (version 1,
// an attachment of a user message) and each copy the AI or "Restore this version" stored (a file
// card with `officeOf: { name, version, storageKey, changed? }`). The file panel beside the chat
// steps through these and asks the server for each one's picture by its storage key.
import { isShowFileCard } from '@/hooks/useChatEngine/sse/showFile';

export interface FileVersion {
    name: string;
    version: number;
    /** The storage key under the person's own prefix. */
    key: string;
    /** The refs the edit that made this version changed (outlined for a moment when it arrives). */
    changed: string[];
}

const STORAGE_FILE = '/api/storage/file/';
const PREVIEW_ENDINGS = ['.pdf', '.pptx', '.pptm', '.docx', '.docm', '.xlsx', '.xlsm'];

const endsWithAny = (name: string, endings: readonly string[]) => endings.some((e) => name.toLowerCase().endsWith(e));

/** A PDF, Word, Excel or PowerPoint file: what the panel can show. */
export const isPreviewableName = (name: unknown): name is string => typeof name === 'string' && endsWithAny(name, PREVIEW_ENDINGS);

/**
 * How the panel shows a file and what can be selected in it: a presentation's objects (pages and a
 * hit map), a Word file's text or a PDF's text and areas (pages with their text layer), a
 * workbook's cells (the panel's own grid). Null: the panel does not show it.
 */
export type PanelMode = 'objects' | 'words' | 'pdf' | 'grid';

const MODES: ReadonlyArray<[string[], PanelMode]> = [
    [['.pptx', '.pptm'], 'objects'], [['.docx', '.docm'], 'words'], [['.pdf'], 'pdf'], [['.xlsx', '.xlsm'], 'grid'],
];

export function panelModeOf(name: string): PanelMode | null {
    return MODES.find(([endings]) => endsWithAny(name, endings))?.[1] ?? null;
}

/** The storage key behind a stored-file address (`/api/storage/file/<encoded key>`), or ''. */
export function storageKeyOfUrl(url: unknown): string {
    if (typeof url !== 'string' || !url.startsWith(STORAGE_FILE)) return '';
    try {
        return url.slice(STORAGE_FILE.length).split('?')[0].split('/').map(decodeURIComponent).join('/');
    } catch {
        return '';
    }
}

/** The address a stored file downloads from. */
export const storageFileUrl = (key: string): string => `${STORAGE_FILE}${key.split('/').map(encodeURIComponent).join('/')}`;

interface AttachmentLike { name?: unknown; storageKey?: unknown; url?: unknown }
interface OfficeOfLike { name?: unknown; version?: unknown; storageKey?: unknown; changed?: unknown }
interface CardLike { url?: unknown; officeOf?: OfficeOfLike | null }
interface MessageLike { role?: unknown; attachments?: unknown; files?: unknown }

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The key of an uploaded file: its kept storage key, or the one in its stored-file address. */
export function attachmentKey(att: AttachmentLike | null | undefined): string {
    if (!att) return '';
    if (typeof att.storageKey === 'string' && att.storageKey) return att.storageKey;
    return storageKeyOfUrl(att.url);
}

/** A card of a changed copy as a version, or null. */
export function cardVersion(card: CardLike | null | undefined): FileVersion | null {
    // A show_file card only asked to show a version that is already there: it is no version of its own.
    if (isShowFileCard(card)) return null;
    const of = card?.officeOf;
    if (!of || typeof of.name !== 'string' || typeof of.version !== 'number') return null;
    const key = typeof of.storageKey === 'string' && of.storageKey ? of.storageKey : storageKeyOfUrl(card?.url);
    if (!key) return null;
    const changed = list(of.changed).filter((r): r is string => typeof r === 'string');
    return { name: of.name, version: of.version, key, changed };
}

/** Every version of `name` in these messages, oldest first, one per version number (the last one wins). */
export function fileVersionsOf(messages: readonly unknown[], name: string): FileVersion[] {
    const byVersion = new Map<number, FileVersion>();
    for (const raw of messages) {
        const msg = raw as MessageLike | null;
        if (!msg) continue;
        for (const a of list(msg.attachments) as AttachmentLike[]) {
            const key = attachmentKey(a);
            if (key && typeof a?.name === 'string' && sameName(a.name, name)) byVersion.set(1, { name: a.name, version: 1, key, changed: [] });
        }
        for (const c of list(msg.files) as CardLike[]) {
            const v = cardVersion(c);
            if (v && sameName(v.name, name)) byVersion.set(v.version, v);
        }
    }
    return [...byVersion.values()].sort((a, b) => a.version - b.version);
}

/** The newest version card in the messages: which file changed last, and to what. */
export function latestCardVersion(messages: readonly unknown[]): FileVersion | null {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const cards = list((messages[i] as MessageLike | null)?.files) as CardLike[];
        for (let j = cards.length - 1; j >= 0; j -= 1) {
            const v = cardVersion(cards[j]);
            if (v) return v;
        }
    }
    return null;
}
