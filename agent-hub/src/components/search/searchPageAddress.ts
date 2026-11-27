import type { SearchScopeKey } from '@/api/queries/shellSearch';

/**
 * The address of the result page (/app/search) for a search: the words, the
 * project it is narrowed to and the scope, so the page opens where the
 * overlay was and a result list can be linked and reloaded.
 */
export function searchPageAddress(query: string, project: string | null = null, scope: SearchScopeKey | string = 'all'): string {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (project) params.set('project', project);
    if (scope && scope !== 'all') params.set('scope', scope);
    const qs = params.toString();
    return `/app/search${qs ? `?${qs}` : ''}`;
}

const SCOPE_KEYS: readonly string[] = ['all', 'chats', 'meetings', 'documents', 'projects', 'tasks'];

/** What a result page address asks for; anything unknown falls back to the default. */
export function readSearchPageAddress(search: string): { query: string; project: string | null; scope: SearchScopeKey } {
    const params = new URLSearchParams(search);
    const scope = params.get('scope') || 'all';
    return {
        query: (params.get('q') || '').slice(0, 200),
        project: params.get('project') || null,
        scope: (SCOPE_KEYS.includes(scope) ? scope : 'all') as SearchScopeKey,
    };
}
