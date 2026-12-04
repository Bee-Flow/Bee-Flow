/**
 * Every file of a chat as the Files menu and overview list it, built from the messages alone:
 *
 *   rows    one per file line: a person's upload with every version made of it (under any name), or a
 *           file the chat made. A file rebuilt from another one (a PDF made from a quote) is a row of its
 *           own, and both rows name each other (`madeFrom` / `derived`).
 *   images  the pictures the person attached and the ones the chat made, oldest first.
 *
 * The versions come from `fileVersionsOf`, the same list the panel beside the chat steps through.
 */
import type { ChatMessage } from '@/hooks/useChatEngine/types';
import { isShowFileCard } from '@/hooks/useChatEngine/sse/showFile';
import { resolveUrl } from '../MessageItem/messageItemHelpers';
import type { GeneratedImage } from '../MessageItem/imageGallery';
import { attachmentKey, cardVersion, fileVersionsOf, isPreviewableName, type FileVersion } from '../sideFile/fileVersions';
import { fileKindOf, type FileKind } from '@/components/files/fileParts';
import { deriveChatSources, type SourceStatus } from './chatSources';


export interface FileRowVersion {
    name: string;
    version: number;
    key: string;
    /** When the message that carried it was stored. */
    at?: string | number;
    origin: 'upload' | 'edit' | 'restore';
    /** A restore: the version it brought back. */
    restoredFrom?: number;
}

/** What Download of a row asks for: the newest card, or the upload itself. */
interface DownloadTarget { url?: string; name?: string; documentId?: string; builtVersion?: string }

export interface ChatFileRow {
    id: string;
    /** The name the file goes by now (its newest version's). */
    name: string;
    kind: FileKind;
    group: 'yours' | 'made';
    /** The file this one was rebuilt from, or null. */
    madeFrom: string | null;
    /** The files rebuilt from this one. */
    derived: string[];
    /** Newest first; empty for a file without versions. */
    versions: FileRowVersion[];
    status: SourceStatus;
    pages?: number;
    download: DownloadTarget | null;
    /** A copy of a made document in Documents (opened there when the panel cannot show the file). */
    documentId?: string;
    webUrl?: string;
    previewable: boolean;
    /** Index of the first and the last message that carried the file. */
    first: number;
    last: number;
    /** The person's library file the newest version is (an upload with the same bytes): Documents lists it as that file. */
    library?: string;
}

export interface ChatImageItem {
    id: string;
    name: string;
    src: string;
    img: GeneratedImage;
    last: number;
    /** The person's library file this attached picture is (the same bytes). */
    library?: string;
}

export interface ChatFileList { rows: ChatFileRow[]; images: ChatImageItem[] }

interface Attachment { name?: unknown; type?: unknown; url?: unknown; content?: unknown; storageKey?: unknown; documentId?: unknown; library?: { documentId?: unknown } | null }
interface Card { name?: unknown; kind?: unknown; url?: unknown; documentId?: unknown; webUrl?: unknown; builtVersion?: unknown; source?: unknown; officeOf?: { name?: unknown; line?: unknown } | null }
interface Seen { at?: string | number; index: number }

interface Line {
    name: string;
    upload: Attachment | null;
    cards: Card[];
    first: number;
    last: number;
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const lower = (s: string) => s.toLowerCase();

/** The library file an attachment is (the server found the same bytes there), or ''. */
const libraryOf = (a: Attachment | null | undefined): string => text(a?.library?.documentId);

const isImageAttachment = (a: Attachment) => text(a.type).startsWith('image/');
const atOf = (msg: ChatMessage): string | number | undefined => (typeof msg.timestamp === 'string' || typeof msg.timestamp === 'number' ? msg.timestamp : undefined);

const cardName = (card: Card): string => text(card.officeOf?.name) || text(card.name);

/** Per card name, the line the newest card of that name says it continues (as the panel resolves it). */
function linesByName(messages: readonly ChatMessage[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const msg of messages) {
        for (const raw of list(msg.files)) {
            const card = raw as Card;
            const line = text(card?.officeOf?.line);
            if (line && !isShowFileCard(card)) out.set(lower(cardName(card)), line);
        }
    }
    return out;
}

function imageOf(src: string | null, img: GeneratedImage, name: string, index: number, n: number): ChatImageItem | null {
    return src ? { id: `${index}:${n}:${src.slice(0, 80)}`, name, src, img, last: index } : null;
}

/** The pictures of one message: the attached ones of a user message, the made ones of an answer. */
function imagesOf(msg: ChatMessage, index: number): ChatImageItem[] {
    const out: ChatImageItem[] = [];
    if (msg.role === 'user') {
        list(msg.attachments).forEach((raw, n) => {
            const a = raw as Attachment;
            if (!a || !isImageAttachment(a)) return;
            const src = resolveUrl(text(a.url)) || text(a.content) || null;
            const item = imageOf(src, { url: text(a.url) || undefined, filename: text(a.name) || undefined, mimeType: text(a.type) }, text(a.name), index, n);
            if (item) out.push(libraryOf(a) ? { ...item, library: libraryOf(a) } : item);
        });
        return out;
    }
    list(msg.images).forEach((raw, n) => {
        const img = raw as GeneratedImage;
        if (!img) return;
        const src = resolveUrl(img.url) || (img.data ? `data:${img.mimeType};base64,${img.data}` : null);
        const item = imageOf(src, img, img.filename || '', index, n);
        if (item) out.push(item);
    });
    return out;
}

/** Walk the messages once: the lines with their upload and cards, where each stored key was seen, the restores. */
function collect(messages: readonly ChatMessage[]) {
    const lines = new Map<string, Line>();
    const seen = new Map<string, Seen>();
    const restores = new Map<string, number>();
    const images: ChatImageItem[] = [];
    const named = linesByName(messages);
    const cardLine = (card: Card): string => named.get(lower(cardName(card))) || cardName(card);
    const lineFor = (name: string, index: number): Line => {
        const id = lower(name);
        const line = lines.get(id) ?? { name, upload: null, cards: [], first: index, last: index };
        line.last = index;
        lines.set(id, line);
        return line;
    };
    messages.forEach((msg, index) => {
        images.push(...imagesOf(msg, index));
        if (msg.role === 'user') {
            for (const raw of list(msg.attachments)) {
                const a = raw as Attachment;
                if (!a || isImageAttachment(a) || !text(a.name)) continue;
                lineFor(text(a.name), index).upload = a;
                const key = attachmentKey(a as { name?: unknown; storageKey?: unknown; url?: unknown });
                if (key) seen.set(key, { at: atOf(msg), index });
            }
            return;
        }
        const restore = msg.fileRestore as { from?: unknown } | undefined;
        for (const raw of list(msg.files)) {
            const card = raw as Card;
            if (!card || isShowFileCard(card) || !cardLine(card)) continue;
            lineFor(cardLine(card), index).cards.push(card);
            const v = cardVersion(card as Parameters<typeof cardVersion>[0]);
            if (!v) continue;
            seen.set(v.key, { at: atOf(msg), index });
            if (typeof restore?.from === 'number') restores.set(v.key, restore.from);
        }
    });
    return { lines, seen, restores, images };
}

function rowVersion(v: FileVersion, seen: Map<string, Seen>, restores: Map<string, number>): FileRowVersion {
    const restoredFrom = restores.get(v.key);
    const origin = v.origin === 'upload' ? 'upload' : typeof restoredFrom === 'number' ? 'restore' : 'edit';
    return { name: v.name, version: v.version, key: v.key, at: seen.get(v.key)?.at, origin, ...(origin === 'restore' ? { restoredFrom } : {}) };
}

/** What Download gives: the newest card (it knows its Documents copy), else the upload. */
function downloadOf(line: Line): DownloadTarget | null {
    const card = line.cards[line.cards.length - 1];
    if (card && text(card.url)) return { url: text(card.url), name: text(card.name), documentId: text(card.documentId) || undefined, builtVersion: text(card.builtVersion) || undefined };
    const url = text(line.upload?.url);
    return url ? { url, name: text(line.upload?.name) } : null;
}

type ReadStates = Map<string, { status: SourceStatus; pages?: number }>;

/** What the chat could read of an upload; a made file is always ready. */
function readStateOf(line: Line, id: string, states: ReadStates): Pick<ChatFileRow, 'status' | 'pages'> {
    const state = line.upload ? states.get(id) : undefined;
    return { status: state?.status ?? 'ready', ...(typeof state?.pages === 'number' ? { pages: state.pages } : {}) };
}

/** Where a made document opens besides the panel: its copy in Documents, or where it lives. */
function elsewhereOf(card: Card | undefined): Pick<ChatFileRow, 'documentId' | 'webUrl'> {
    const documentId = text(card?.documentId);
    const webUrl = text(card?.webUrl);
    return { ...(documentId ? { documentId } : {}), ...(webUrl ? { webUrl } : {}) };
}

/** The library file a row is: its newest version is the upload, and the upload has a library file's bytes. */
function libraryTwinOf(line: Line, versions: readonly FileRowVersion[]): Pick<ChatFileRow, 'library'> {
    const library = versions[0]?.origin === 'upload' ? libraryOf(line.upload) : '';
    return library ? { library } : {};
}

function rowOf(id: string, line: Line, messages: readonly ChatMessage[], ctx: ReturnType<typeof collect>, states: ReadStates): ChatFileRow {
    const all = fileVersionsOf(messages, line.name);
    const source = all.find((v) => v.origin === 'source') ?? null;
    const versions = all.filter((v) => v.origin !== 'source').map((v) => rowVersion(v, ctx.seen, ctx.restores)).reverse();
    const last = line.cards[line.cards.length - 1];
    const name = versions[0]?.name || text(last?.officeOf?.name) || text(last?.name) || line.name;
    return {
        id, name, kind: fileKindOf(name, last?.kind), group: line.upload ? 'yours' : 'made',
        madeFrom: source?.name ?? null, derived: [], versions,
        ...readStateOf(line, id, states),
        download: downloadOf(line),
        ...elsewhereOf(last),
        previewable: versions.length > 0 && isPreviewableName(name),
        first: line.first, last: line.last,
        ...libraryTwinOf(line, versions),
    };
}

/** The row a name belongs to: its own line, or the line one of whose versions carries that name. */
export function rowNamed(rows: readonly ChatFileRow[], name: string): ChatFileRow | null {
    const n = lower(name);
    return rows.find((r) => lower(r.name) === n || r.id === n) ?? rows.find((r) => r.versions.some((v) => lower(v.name) === n)) ?? null;
}

/** The chat's files and pictures. `busy`: a turn is running (the newest uploads are still being read). */
export function chatFileList(messages: readonly ChatMessage[], busy = false): ChatFileList {
    const ctx = collect(messages);
    const states = new Map(deriveChatSources(messages, busy).map((s) => [s.key, { status: s.status, pages: s.pages }]));
    const rows = [...ctx.lines.entries()].map(([id, line]) => rowOf(id, line, messages, ctx, states));
    for (const row of rows) {
        const from = row.madeFrom ? rowNamed(rows, row.madeFrom) : null;
        if (from && from !== row) from.derived.push(row.name);
    }
    return { rows, images: ctx.images };
}

/** How many entries the Files button counts: every file row and every picture (versions never count). */
export const fileCount = (files: ChatFileList): number => files.rows.length + files.images.length;
