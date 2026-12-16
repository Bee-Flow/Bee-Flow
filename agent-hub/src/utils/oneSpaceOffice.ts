import type { PageOpening } from './oneSpacePage';

// The embedded Hub has its own JavaScript realm. Keep a single private link
// here, never in the browser's storage or in the file sent with the message.
interface Guard {
    permits: (id: string | null, files: readonly unknown[]) => boolean;
}
let guard: Guard | undefined;

export function bindOffice(lease: Guard) {
    if (guard) return null;
    guard = lease;
    return () => { if (lease === guard) guard = undefined; };
}

export function officeConversation(rows: readonly unknown[] | null | undefined) {
    return !!rows?.some(raw => {
        const row = raw as { role?: unknown; oneSpaceDocument?: unknown } | null;
        return row?.role === 'user' && row.oneSpaceDocument === true;
    });
}

export function activeOffice() { return guard; }

// Bind the server-assigned id of a fresh chat to that specific first send.
const openingFiles = new WeakMap<object, PageOpening>();
export function withOneSpaceDocument(attachments: object, send: () => void, opening: PageOpening): void {
    openingFiles.set(attachments, opening);
    try { send(); } finally { openingFiles.delete(attachments); }
}

export function takeDocumentOpening(attachments: object) {
    const opening = openingFiles.get(attachments);
    openingFiles.delete(attachments);
    return opening;
}
