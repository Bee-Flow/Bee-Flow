// GENERATED from agent-hub/src/components/chat/sideFile/fileVersions.ts by scripts/gen-shared-mirror.mjs — do not edit
// The versions of a person's file in a chat, as the messages carry them: the upload (version 1,
// an attachment of a user message) and each copy the AI or "Restore this version" stored (a file
// card with `officeOf: { name, version, storageKey, changed?, line?, derivedFrom? }`). The file panel
// beside the chat steps through these and asks the server for each one's picture by its storage key.
//
// A line: a copy the AI saved under another name continues the file it was made from (`line` names
// that file), so the person's upload stays its version 1, shown as the original. A file the chat
// REBUILT from another one (a PDF made from a quote: a card whose `derivedFrom` names another file and
// that no edit of the line made) shows that source one step before its first version, as version 0:
// the original it was made from, to look at, not to restore.
import { isShowFileCard } from './showFile';

export interface FileVersion {
    name: string;
    version: number;
    /** The storage key under the person's own prefix. */
    key: string;
    /** The refs the edit that made this version changed (outlined for a moment when it arrives). */
    changed: string[];
    /** upload: the person's own file, version 1 of its line; source: the file a rebuilt file was made from (version 0, not restorable). */
    origin?: 'upload' | 'source';
}

/** What the version bar needs to say about a version. */
export type VersionStep = Pick<FileVersion, 'name' | 'version' | 'origin'>;

/** The number the file a rebuilt file was made from takes: one step before its first version. */
const SOURCE_VERSION = 0;

/** Whether a version can be restored as the newest one (the source of a rebuilt file is another file). */
export const isRestorable = (step: VersionStep | null | undefined): boolean => step?.origin !== 'source';

const STORAGE_FILE = '/api/storage/file/';
const PREVIEW_ENDINGS = ['.pdf', '.pptx', '.pptm', '.docx', '.docm', '.xlsx', '.xlsm'];

const endsWithAny = (name: string, endings: readonly string[]) => endings.some((e) => name.toLowerCase().endsWith(e));

/** A PDF, Word, Excel or PowerPoint file: what the panel can show. */
export const isPreviewableName = (name: unknown): name is string => typeof name === 'string' && endsWithAny(name, PREVIEW_ENDINGS);

const PICTURE_ENDINGS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];

/** A picture: the panel shows the picture itself, there are no pages to make of it. */
export const isPictureName = (name: unknown): name is string => typeof name === 'string' && endsWithAny(name, PICTURE_ENDINGS);

/**
 * A version of a Documents file, by its storage key (`users/<owner>/library/<document>/v<version>-…`): the document and
 * the version, or null. Its bytes come from the document's own route, never from the storage proxy.
 */
export function libraryVersionOfKey(key: string): { documentId: string; version: number } | null {
    const parts = key.split('/');
    if (parts.length !== 5 || parts[0] !== 'users' || parts[2] !== 'library' || !parts[3]) return null;
    const last = parts[4] ?? '';
    const dash = last.indexOf('-');
    if (!last.startsWith('v') || dash < 2) return null;
    const version = Number(last.slice(1, dash));
    return Number.isSafeInteger(version) && version >= 1 ? { documentId: parts[3], version } : null;
}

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
        return (url.slice(STORAGE_FILE.length).split('?')[0] ?? '').split('/').map(decodeURIComponent).join('/');
    } catch {
        return '';
    }
}

/** The address a stored file downloads from. */
export const storageFileUrl = (key: string): string => `${STORAGE_FILE}${key.split('/').map(encodeURIComponent).join('/')}`;

interface AttachmentLike { name?: unknown; storageKey?: unknown; url?: unknown }
interface OfficeOfLike { name?: unknown; version?: unknown; storageKey?: unknown; changed?: unknown; line?: unknown; derivedFrom?: { name?: unknown; version?: unknown } | null }
interface CardLike { url?: unknown; name?: unknown; source?: unknown; officeOf?: OfficeOfLike | null }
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

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

interface CardFile { card: CardLike; version: FileVersion }

/** The uploads and the version cards of these messages, in order. */
/** A stored file's card from before cards named their version: version 1 of its name. */
function plainCardVersion(card: CardLike | null | undefined): FileVersion | null {
    if (!card || card.officeOf || isShowFileCard(card) || typeof card.name !== 'string' || !card.name) return null;
    const key = storageKeyOfUrl(card.url);
    return key ? { name: card.name, version: 1, key, changed: [] } : null;
}

function filesOf(messages: readonly unknown[]): { uploads: FileVersion[]; cards: CardFile[]; plain: FileVersion[] } {
    const uploads: FileVersion[] = [];
    const cards: CardFile[] = [];
    const plain: FileVersion[] = [];
    for (const raw of messages) {
        const msg = raw as MessageLike | null;
        if (!msg) continue;
        for (const a of list(msg.attachments) as AttachmentLike[]) {
            const key = attachmentKey(a);
            if (key && typeof a?.name === 'string') uploads.push({ name: a.name, version: 1, key, changed: [], origin: 'upload' });
        }
        for (const c of list(msg.files) as CardLike[]) {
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
        const line = text(card.officeOf?.line);
        if (line && sameName(version.name, name)) return line;
    }
    return name;
}

/** The version `from` names among these files (the upload for version 1), or null. */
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
    const fromName = text(from?.name);
    if (!fromName || sameName(fromName, line) || typeof from?.version !== 'number') return null;
    const found = findVersion(uploads, cards, { name: fromName, version: from.version });
    return found && { ...found, version: SOURCE_VERSION, changed: [], origin: 'source' };
}

/**
 * Every version of `name`'s line in these messages, oldest first, one per version number (the last one
 * wins): the upload as version 1 (`origin: 'upload'`), each stored copy under any name of the line, and
 * for a rebuilt file the file it was made from as version 0 (`origin: 'source'`).
 */
export function fileVersionsOf(messages: readonly unknown[], name: string): FileVersion[] {
    const { uploads, cards, plain } = filesOf(messages);
    const line = lineOf(cards, name);
    const byVersion = new Map<number, FileVersion>();
    for (const u of uploads) if (sameName(u.name, line)) byVersion.set(1, u);
    const members = cards.filter(({ card, version }) => sameName(version.name, line) || sameName(text(card.officeOf?.line), line));
    for (const { version } of members) byVersion.set(version.version, version);
    const source = sourceOf(uploads, cards, members, line);
    if (source) byVersion.set(SOURCE_VERSION, source);
    // A file only older cards show (made before cards named their version) still opens: its newest card is version 1.
    const older = byVersion.size ? undefined : plain.filter((v) => sameName(v.name, line)).at(-1);
    if (older) byVersion.set(1, older);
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
