import type { SseHandlerMap } from '../handlerTypes';
import type { ChatSourceRecord } from '../../types';

/** What the server says it could read of one file (server: directChat/attachmentFormats.js ReadState). */
export interface FileReadState {
    state: 'read' | 'scan' | 'pictures' | 'unreadable';
    pages?: number;
}

interface ReadFile {
    name: string;
    read?: FileReadState;
    url?: string;
}

const STATES = new Set(['read', 'scan', 'pictures', 'unreadable']);
const SOURCE_STATES = new Set(['ready', 'partial', 'unavailable']);

function asReadFile(raw: unknown): ReadFile | null {
    if (!raw || typeof raw !== 'object') return null;
    const f = raw as { name?: unknown; read?: { state?: unknown; pages?: unknown } | null; url?: unknown };
    if (typeof f.name !== 'string') return null;
    const out: ReadFile = { name: f.name };
    if (f.read && typeof f.read.state === 'string' && STATES.has(f.read.state)) {
        out.read = { state: f.read.state as FileReadState['state'], ...(typeof f.read.pages === 'number' ? { pages: f.read.pages } : {}) };
    }
    // Only our own file route: the chip links to it.
    if (typeof f.url === 'string' && f.url.startsWith('/api/storage/file/')) out.url = f.url;
    return out;
}

/**
 * Put the read states onto the attachments of the message just sent, matched
 * by name in order (the same name twice takes the next one).
 */
export function mergeReadStates(attachments: unknown[], files: unknown[]): unknown[] {
    const pending = files.map(asReadFile).filter((f): f is ReadFile => f !== null);
    return attachments.map(att => {
        if (!att || typeof att !== 'object') return att;
        const a = att as { name?: unknown; url?: unknown };
        const at = pending.findIndex(f => f.name === a.name);
        if (at === -1) return att;
        const [f] = pending.splice(at, 1);
        return { ...a, ...(f.read ? { read: f.read } : {}), ...(f.url && !a.url ? { url: f.url } : {}) };
    });
}

/** The `chat_sources` payload, checked: names and known states only. */
export function asChatSources(files: unknown[]): ChatSourceRecord[] {
    const out: ChatSourceRecord[] = [];
    for (const raw of files) {
        if (!raw || typeof raw !== 'object') continue;
        const f = raw as { name?: unknown; state?: unknown };
        if (typeof f.name !== 'string' || !f.name || typeof f.state !== 'string' || !SOURCE_STATES.has(f.state)) continue;
        out.push({ name: f.name, state: f.state as ChatSourceRecord['state'] });
    }
    return out;
}

/** `names` added to `basedOn`, each name once (case-insensitive), in arrival order. */
export function withBasedOn(basedOn: string[] | undefined, names: string[]): string[] {
    const out = [...(basedOn ?? [])];
    const seen = new Set(out.map(n => n.toLowerCase()));
    for (const name of names) {
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(name);
    }
    return out;
}

/** The files of this turn the answer could read: not unreadable, not a picture. */
function readableNames(files: unknown[], attachments: unknown[]): string[] {
    const images = new Set(attachments
        .filter((a): a is { name: string; type: string } => !!a && typeof a === 'object'
            && typeof (a as { name?: unknown }).name === 'string'
            && typeof (a as { type?: unknown }).type === 'string'
            && (a as { type: string }).type.startsWith('image/'))
        .map(a => a.name));
    return files.map(asReadFile)
        .filter((f): f is ReadFile => f !== null && f.read?.state !== 'unreadable' && !images.has(f.name))
        .map(f => f.name);
}

/**
 * `attachments_read`: the chips of the user's message say what was read, and
 * open the file; the answer is based on the files it could read.
 * `chat_sources`: the state of the chat's earlier files for this answer.
 */
export const attachmentHandlers: SseHandlerMap = {
    attachments_read(ctx, data, ids) {
        const files = Array.isArray(data.files) ? data.files : [];
        if (files.length === 0) return;
        ctx.setMessages(prev => {
            const sent = prev.find(m => m.id === ids.userMsgId);
            const names = readableNames(files, Array.isArray(sent?.attachments) ? sent.attachments : []);
            return prev.map(m => {
                if (m.id === ids.userMsgId && Array.isArray(m.attachments)) return { ...m, attachments: mergeReadStates(m.attachments, files) };
                if (m.id === ids.assistantMsgId && names.length > 0) return { ...m, basedOn: withBasedOn(m.basedOn, names) };
                return m;
            });
        });
    },
    chat_sources(ctx, data, ids) {
        const sources = asChatSources(Array.isArray(data.files) ? data.files : []);
        if (sources.length === 0) return;
        const usable = sources.filter(s => s.state !== 'unavailable').map(s => s.name);
        ctx.setMessages(prev => prev.map(m => (
            m.id === ids.assistantMsgId
                ? { ...m, chatSources: sources, basedOn: withBasedOn(m.basedOn, usable) }
                : m
        )));
    },
};
