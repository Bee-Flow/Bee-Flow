/**
 * Every file of a chat as the Files list shows it, built from the messages
 * alone: one row per file line, either a file the person attached with every
 * version made of it (under any name), or a file the chat made. A file rebuilt
 * from another one (a PDF made from a quote) is a row of its own, and both rows
 * name each other. The versions come from fileVersions.ts. A port of the web's
 * sources/chatFileList.ts (rows only: the phone lists pictures elsewhere).
 */

import { attachmentKey, cardVersion, fileVersionsOf, isPreviewableName, type FileVersion } from './fileVersions';
import type { ChatMessage, GeneratedFile } from './types';

export interface FileRowVersion {
    name: string;
    version: number;
    /** The storage key of this version. */
    key: string;
    /** When the message that carried it was stored. */
    at?: string;
    origin: 'upload' | 'edit' | 'restore';
    /** A restore: the version it brought back. */
    restoredFrom?: number;
}

/** What Download of a row asks for: the newest card, or the upload itself. */
export interface DownloadTarget { url?: string; name?: string; documentId?: string; builtVersion?: string }

export interface ChatFileRow {
    id: string;
    /** The name the file goes by now (its newest version's). */
    name: string;
    group: 'yours' | 'made';
    /** The file this one was rebuilt from, or null. */
    madeFrom: string | null;
    /** The files rebuilt from this one. */
    derived: string[];
    /** Newest first; empty for a file without versions. */
    versions: FileRowVersion[];
    download: DownloadTarget | null;
    /** A copy of a made document in Documents. */
    documentId?: string;
    webUrl?: string;
    previewable: boolean;
}

type Upload = NonNullable<ChatMessage['attachments']>[number];
interface Line { name: string; upload: Upload | null; cards: GeneratedFile[] }
interface Seen { at?: string }

const lower = (s: string) => s.toLowerCase();
const isImage = (a: Upload) => (a.mimeType ?? '').startsWith('image/');
const cardName = (card: GeneratedFile): string => card.officeOf?.name || card.name || '';

/** Per card name, the line the newest card of that name says it continues. */
function linesByName(messages: readonly ChatMessage[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const msg of messages) {
        for (const card of msg.files ?? []) {
            const line = card.officeOf?.line;
            if (line) out.set(lower(cardName(card)), line);
        }
    }
    return out;
}

/** Walk the messages once: the lines with their upload and cards, where each stored key was seen, the restores. */
function collect(messages: readonly ChatMessage[]) {
    const lines = new Map<string, Line>();
    const seen = new Map<string, Seen>();
    const restores = new Map<string, number>();
    const named = linesByName(messages);
    const lineFor = (name: string): Line => {
        const line = lines.get(lower(name)) ?? { name, upload: null, cards: [] };
        lines.set(lower(name), line);
        return line;
    };
    for (const msg of messages) {
        if (msg.role === 'user') {
            for (const a of msg.attachments ?? []) {
                if (isImage(a) || !a.name) continue;
                lineFor(a.name).upload = a;
                const stored = attachmentKey(a);
                if (stored) seen.set(stored, { at: msg.createdAt });
            }
            continue;
        }
        for (const card of msg.files ?? []) {
            const name = named.get(lower(cardName(card))) || cardName(card);
            if (!name) continue;
            lineFor(name).cards.push(card);
            const version = cardVersion(card);
            if (!version) continue;
            seen.set(version.key, { at: msg.createdAt });
            if (msg.fileRestore) restores.set(version.key, msg.fileRestore.from);
        }
    }
    return { lines, seen, restores };
}

function rowVersion(v: FileVersion, seen: Map<string, Seen>, restores: Map<string, number>): FileRowVersion {
    const restoredFrom = restores.get(v.key);
    const origin = v.origin === 'upload' ? 'upload' : typeof restoredFrom === 'number' ? 'restore' : 'edit';
    return { name: v.name, version: v.version, key: v.key, at: seen.get(v.key)?.at, origin, ...(origin === 'restore' ? { restoredFrom } : {}) };
}

function downloadOf(line: Line): DownloadTarget | null {
    const card = line.cards[line.cards.length - 1];
    if (card?.url) return { url: card.url, name: card.name, documentId: card.documentId, builtVersion: card.builtVersion };
    const url = line.upload?.url;
    return url ? { url, name: line.upload?.name } : null;
}

function rowOf(id: string, line: Line, messages: readonly ChatMessage[], ctx: ReturnType<typeof collect>): ChatFileRow {
    const all = fileVersionsOf(messages, line.name);
    const source = all.find((v) => v.origin === 'source') ?? null;
    const versions = all.filter((v) => v.origin !== 'source').map((v) => rowVersion(v, ctx.seen, ctx.restores)).reverse();
    const last = line.cards[line.cards.length - 1];
    const name = versions[0]?.name || (last ? cardName(last) : '') || line.name;
    return {
        id, name, group: line.upload ? 'yours' : 'made',
        madeFrom: source?.name ?? null, derived: [], versions,
        download: downloadOf(line),
        ...(last?.documentId ? { documentId: last.documentId } : {}),
        ...(last?.webUrl ? { webUrl: last.webUrl } : {}),
        previewable: versions.length > 0 && isPreviewableName(name),
    };
}

/** The row a name belongs to: its own line, or the line one of whose versions carries that name. */
export function rowNamed(rows: readonly ChatFileRow[], name: string): ChatFileRow | null {
    const n = lower(name);
    return rows.find((r) => lower(r.name) === n || r.id === n) ?? rows.find((r) => r.versions.some((v) => lower(v.name) === n)) ?? null;
}

/** The chat's files, one row per file line. */
export function chatFileRows(messages: readonly ChatMessage[]): ChatFileRow[] {
    const ctx = collect(messages);
    const rows = [...ctx.lines.entries()].map(([id, line]) => rowOf(id, line, messages, ctx));
    for (const row of rows) {
        const from = row.madeFrom ? rowNamed(rows, row.madeFrom) : null;
        if (from && from !== row) from.derived.push(row.name);
    }
    return rows;
}
