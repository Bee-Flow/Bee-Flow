import type { SseHandlerMap } from '../handlerTypes';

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

/** `attachments_read`: the chips of the user's message say what was read, and open the file. */
export const attachmentHandlers: SseHandlerMap = {
    attachments_read(ctx, data, ids) {
        const files = Array.isArray(data.files) ? data.files : [];
        if (files.length === 0) return;
        ctx.setMessages(prev => prev.map(m =>
            m.id === ids.userMsgId && Array.isArray(m.attachments)
                ? { ...m, attachments: mergeReadStates(m.attachments, files) }
                : m
        ));
    },
};
