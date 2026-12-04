/**
 * The versions of a person's file in a chat, as its messages carry them: the
 * upload (version 1) and each copy the assistant or "Restore" stored (a file
 * card with `officeOf`). A port of the web's sideFile/fileVersions.ts; the
 * lockstep test runs both on the same messages.
 *
 * A line: a copy saved under another name continues the file it was made from
 * (`line` names that file). A file rebuilt from another one (a PDF made from a
 * quote) shows that source one step before its first version, as version 0:
 * something to look at, not to restore.
 */

import type { ChatMessage, GeneratedFile } from './types';

export interface FileVersion {
    name: string;
    version: number;
    /** The storage key under the person's own prefix. */
    key: string;
    /** upload: the person's own file (version 1); source: the file a rebuilt file was made from (version 0). */
    origin?: 'upload' | 'source';
}

const SOURCE_VERSION = 0;
const STORAGE_FILE = '/api/storage/file/';
const PREVIEW_ENDINGS = ['.pdf', '.pptx', '.pptm', '.docx', '.docm', '.xlsx', '.xlsm'];

const endsWithAny = (name: string, endings: readonly string[]) => endings.some((e) => name.toLowerCase().endsWith(e));
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A PDF, Word, Excel or PowerPoint file: what can be shown as pages. */
export const isPreviewableName = (name: unknown): name is string => typeof name === 'string' && endsWithAny(name, PREVIEW_ENDINGS);

/** Whether a version can be restored as the newest one (the source of a rebuilt file is another file). */
export const isRestorable = (step: Pick<FileVersion, 'origin'> | null | undefined): boolean => step?.origin !== 'source';

/** The storage key behind a stored-file address (`/api/storage/file/<encoded key>`), or ''. */
export function storageKeyOfUrl(url: unknown): string {
    if (typeof url !== 'string' || !url.startsWith(STORAGE_FILE)) return '';
    try {
        return (url.slice(STORAGE_FILE.length).split('?')[0] ?? '').split('/').map(decodeURIComponent).join('/');
    } catch {
        return '';
    }
}

/** The address a stored file downloads from. */
export const storageFileUrl = (storageKey: string): string => `${STORAGE_FILE}${storageKey.split('/').map(encodeURIComponent).join('/')}`;

/** A version of a Documents file by its storage key (`users/<owner>/library/<document>/v<version>-…`), or null. */
export function libraryVersionOfKey(key: string): { documentId: string; version: number } | null {
    const parts = key.split('/');
    if (parts.length !== 5 || parts[0] !== 'users' || parts[2] !== 'library' || !parts[3]) return null;
    const last = parts[4] ?? '';
    const dash = last.indexOf('-');
    if (!last.startsWith('v') || dash < 2) return null;
    const version = Number(last.slice(1, dash));
    return Number.isSafeInteger(version) && version >= 1 ? { documentId: parts[3], version } : null;
}

interface AttachmentLike { name?: string; storageKey?: string; url?: string }

/** The key of an uploaded file: its kept storage key, or the one in its stored-file address. */
export function attachmentKey(att: AttachmentLike | null | undefined): string {
    if (!att) return '';
    if (typeof att.storageKey === 'string' && att.storageKey) return att.storageKey;
    return storageKeyOfUrl(att.url);
}

/** A card of a changed copy as a version, or null. */
export function cardVersion(card: GeneratedFile | null | undefined): FileVersion | null {
    const of = card?.officeOf;
    if (!of || typeof of.name !== 'string' || typeof of.version !== 'number') return null;
    const key = of.storageKey || storageKeyOfUrl(card?.url);
    return key ? { name: of.name, version: of.version, key } : null;
}

/** A stored file's card from before cards named their version: version 1 of its name. */
function plainCardVersion(card: GeneratedFile): FileVersion | null {
    if (card.officeOf || !card.name) return null;
    const key = storageKeyOfUrl(card.url);
    return key ? { name: card.name, version: 1, key } : null;
}

interface CardFile { card: GeneratedFile; version: FileVersion }

function filesOf(messages: readonly ChatMessage[]): { uploads: FileVersion[]; cards: CardFile[]; plain: FileVersion[] } {
    const uploads: FileVersion[] = [];
    const cards: CardFile[] = [];
    const plain: FileVersion[] = [];
    for (const msg of messages) {
        for (const a of msg.attachments ?? []) {
            const key = attachmentKey(a);
            if (key && typeof a.name === 'string') uploads.push({ name: a.name, version: 1, key, origin: 'upload' });
        }
        for (const c of msg.files ?? []) {
            const version = cardVersion(c);
            if (version) cards.push({ card: c, version });
            const older = plainCardVersion(c);
            if (older) plain.push(older);
        }
    }
    return { uploads, cards, plain };
}

/** The name of the line `name` belongs to: the `line` its newest card names, else the name itself. */
function lineOf(cards: readonly CardFile[], name: string): string {
    for (let i = cards.length - 1; i >= 0; i -= 1) {
        const { card, version } = cards[i] as CardFile;
        const line = card.officeOf?.line ?? '';
        if (line && sameName(version.name, name)) return line;
    }
    return name;
}

function findVersion(uploads: readonly FileVersion[], cards: readonly CardFile[], from: { name: string; version: number }): FileVersion | null {
    for (let i = cards.length - 1; i >= 0; i -= 1) {
        const v = (cards[i] as CardFile).version;
        if (sameName(v.name, from.name) && v.version === from.version) return v;
    }
    if (from.version !== 1) return null;
    return [...uploads].reverse().find((u) => sameName(u.name, from.name)) ?? null;
}

/** The file a rebuilt line was made from: the other file its first card (not an edit of the line) says it came from. */
function sourceOf(uploads: readonly FileVersion[], cards: readonly CardFile[], members: readonly CardFile[], line: string): FileVersion | null {
    const first = [...members].sort((a, b) => a.version.version - b.version.version)[0];
    if (!first || first.card.source === 'office_edit') return null;
    const from = first.card.officeOf?.derivedFrom;
    const fromName = from?.name ?? '';
    if (!fromName || sameName(fromName, line) || typeof from?.version !== 'number') return null;
    const found = findVersion(uploads, cards, { name: fromName, version: from.version });
    return found && { ...found, version: SOURCE_VERSION, origin: 'source' };
}

/**
 * Every version of `name`'s line in these messages, oldest first, one per
 * version number (the last one wins): the upload as version 1, each stored copy
 * under any name of the line, and for a rebuilt file its source as version 0.
 */
export function fileVersionsOf(messages: readonly ChatMessage[], name: string): FileVersion[] {
    const { uploads, cards, plain } = filesOf(messages);
    const line = lineOf(cards, name);
    const byVersion = new Map<number, FileVersion>();
    for (const u of uploads) if (sameName(u.name, line)) byVersion.set(1, u);
    const members = cards.filter(({ card, version }) => sameName(version.name, line) || sameName(card.officeOf?.line ?? '', line));
    for (const { version } of members) byVersion.set(version.version, version);
    const source = sourceOf(uploads, cards, members, line);
    if (source) byVersion.set(SOURCE_VERSION, source);
    const older = byVersion.size ? undefined : plain.filter((v) => sameName(v.name, line)).at(-1);
    if (older) byVersion.set(1, older);
    return [...byVersion.values()].sort((a, b) => a.version - b.version);
}

/**
 * Where one version downloads from: a Documents file's version by its document's own route (never the storage proxy),
 * any other by its stored-file address under the name it is saved as.
 */
export function versionDownloadPath({ key }: Pick<FileVersion, 'key'>, saveAs: string): string {
    const library = libraryVersionOfKey(key);
    if (library) return `/api/studio-documents/${encodeURIComponent(library.documentId)}/file/download?${new URLSearchParams({ version: String(library.version) }).toString()}`;
    return `${storageFileUrl(key)}?${new URLSearchParams({ name: saveAs }).toString()}`;
}
