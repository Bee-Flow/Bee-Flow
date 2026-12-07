/**
 * The chat on screen when it is shared into a project, for the stored files its messages show.
 *
 * A picture a web search kept, an image the AI made, an attachment: each is stored under the prefix of the person who
 * asked, and the storage proxy serves that prefix to that person alone. In a chat shared into a project every member
 * reads the same messages, so the address of such a file names the chat it is shown in (`?conv=<id>&type=agent|direct`)
 * and the server serves it when the reader may read that chat and a message of the file's owner names it
 * (server/core/conversation/sharedThreadFiles.mts). Outside a shared chat every address stays as it was.
 */
import { createContext, useCallback, useContext } from 'react';
import { API_BASE } from '@/utils/helpers';

export type SharedThreadType = 'agent' | 'direct';

export interface StoredFileScope {
    conversationId: string;
    type: SharedThreadType;
}

/** Set by StoredFileScopeProvider around the messages of a chat shared into a project; null everywhere else. */
export const StoredFileScopeContext = createContext<StoredFileScope | null>(null);

const STORED_FILE = '/api/storage/file/';

/** What may stand before /api/ in an address of this server: nothing, the API base, or this page's origin. */
function isOwnPrefix(prefix: string, apiBase: string): boolean {
    if (prefix === '' || prefix === apiBase) return true;
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    return origin !== '' && (prefix === origin || prefix === `${origin}${apiBase}`);
}

/**
 * `url` with the shared chat named in it when it is a stored file of this server; any other address, and every
 * address outside a shared chat, comes back unchanged. An address that already names a chat keeps it.
 */
export function scopeStoredFileUrl(url: string, scope: StoredFileScope | null, apiBase: string = API_BASE || ''): string {
    if (!scope || !url) return url;
    const at = url.indexOf(STORED_FILE);
    if (at < 0 || !isOwnPrefix(url.slice(0, at), apiBase)) return url;
    const hash = url.indexOf('#', at);
    const base = hash < 0 ? url : url.slice(0, hash);
    const fragment = hash < 0 ? '' : url.slice(hash);
    if (base.includes('?conv=') || base.includes('&conv=')) return url;
    const named = `conv=${encodeURIComponent(scope.conversationId)}&type=${scope.type}`;
    return `${base}${base.includes('?') ? '&' : '?'}${named}${fragment}`;
}

/** Names the shared chat on screen in a stored file's address; leaves it alone outside one. */
export function useStoredFileUrl(): <T extends string | null | undefined>(url: T) => T {
    const scope = useContext(StoredFileScopeContext);
    return useCallback(<T extends string | null | undefined>(url: T): T => (url ? scopeStoredFileUrl(url, scope) as T : url), [scope]);
}
