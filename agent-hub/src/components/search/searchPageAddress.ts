import { FILTER_KEYS, type SearchFilterKey } from '../shell/searchGroups';

/**
 * The address of the result page (/app/search) for a search: the words, the
 * project it is narrowed to and the scope, so the page opens where the
 * overlay was and a result list can be linked and reloaded.
 */
export function searchPageAddress(query: string, project: string | null = null, scope: SearchFilterKey | string = 'all'): string {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (project) params.set('project', project);
    if (scope && scope !== 'all') params.set('scope', scope);
    const qs = params.toString();
    return `/app/search${qs ? `?${qs}` : ''}`;
}

/** What a result page address asks for; anything unknown falls back to the default. */
export function readSearchPageAddress(search: string): { query: string; project: string | null; scope: SearchFilterKey } {
    const params = new URLSearchParams(search);
    const scope = params.get('scope') || 'all';
    return {
        query: (params.get('q') || '').slice(0, 200),
        project: params.get('project') || null,
        scope: (FILTER_KEYS as readonly string[]).includes(scope) ? scope as SearchFilterKey : 'all',
    };
}
