// The data side of the GUI translation table: the locale's strings (one read,
// every key of the server's dictionary, about 46,000), the inline save, and the
// filter over the WHOLE set. The table renders one page of the filtered keys at
// a time (GUI_PAGE_SIZE); search, the section and the Missing/Translated choice
// always run over every key, so the counts and a search find rows on any page.

import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getLanguages, sendLanguagesJson } from '@/api/languages';
import { logger } from '@/utils/logger';

/** Rows on one page of the table. */
export const GUI_PAGE_SIZE = 100;

export interface GuiStats {
    translated?: number;
    total?: number;
    missing?: number;
    progress?: number;
}

/** GET /api/languages/:locale/gui */
export interface GuiData {
    defaults?: Record<string, string>;
    translations?: Record<string, string>;
    namespaces?: string[];
    stats?: GuiStats;
}

export type ShowOnly = 'all' | 'missing' | 'translated';

export interface FilterState {
    search: string;
    namespace: string;
    showOnly: ShowOnly;
}

/** One key, with its key and its English default in lower case, made once per read rather than per keystroke. */
interface IndexedKey {
    key: string;
    keyLower: string;
    defaultLower: string;
}

/** The lower-case search index of a dictionary. */
export function indexKeys(defaults: Record<string, string>): IndexedKey[] {
    return Object.keys(defaults).map(key => ({ key, keyLower: key.toLowerCase(), defaultLower: defaults[key].toLowerCase() }));
}

/**
 * The keys that match the filter, in dictionary order. A key in `kept` (a row
 * edited while this filter is on) passes the Missing/Translated test, so a row
 * does not vanish from under the cursor the moment its translation is saved;
 * search and section still apply to it.
 */
export function filterKeys(index: readonly IndexedKey[], translations: Record<string, string>, { search, namespace, showOnly }: FilterState, kept: ReadonlySet<string> = new Set()): string[] {
    const needle = search.toLowerCase();
    const prefix = namespace + '.';
    const out: string[] = [];
    for (const { key, keyLower, defaultLower } of index) {
        if (namespace !== 'all' && !key.startsWith(prefix)) continue;
        if (!kept.has(key)) {
            if (showOnly === 'missing' && translations[key]) continue;
            if (showOnly === 'translated' && !translations[key]) continue;
        }
        if (needle && !keyLower.includes(needle) && !defaultLower.includes(needle)) continue;
        out.push(key);
    }
    return out;
}

/** The first row of the last page, for a list of `total` rows. */
export function lastPageOffset(total: number, pageSize = GUI_PAGE_SIZE): number {
    return Math.max(0, Math.ceil(total / pageSize) - 1) * pageSize;
}

const NO_TRANSLATIONS: Record<string, string> = {};
const NO_DEFAULTS: Record<string, string> = {};

/** Load the locale's GUI strings; `reload` refetches after an AI run. */
export function useGuiStrings(locale: string) {
    const queryClient = useQueryClient();
    const query = useQuery<GuiData>({
        queryKey: ['languages', locale, 'gui'],
        staleTime: 0,
        retry: false,
        queryFn: async () => (await getLanguages(`${locale}/gui`)).json(),
    });
    const data = query.data ?? null;
    const translations = data?.translations ?? NO_TRANSLATIONS;
    const defaults = data?.defaults ?? NO_DEFAULTS;
    const index = useMemo(() => indexKeys(defaults), [defaults]);
    const [savedKey, setSavedKey] = useState<string | null>(null);
    const { refetch } = query;
    const reload = useCallback(() => { void refetch(); }, [refetch]);

    const save = useMutation({
        mutationFn: async ({ stringKey, value }: { stringKey: string; value: string }) => {
            const res = await sendLanguagesJson('PATCH', `${locale}/gui`, { updates: { [stringKey]: value } });
            return res.ok ? { stringKey, result: await res.json() } : null;
        },
        onSuccess: (saved) => {
            if (!saved) return;
            queryClient.setQueryData<GuiData>(['languages', locale, 'gui'], (prev) => (prev ? { ...prev, translations: saved.result.translations } : prev));
            setSavedKey(saved.stringKey);
            setTimeout(() => setSavedKey(null), 1500);
        },
        onError: (err) => logger.warn('GUI string save failed', err),
    });
    const { mutate } = save;
    const saveTranslation = useCallback((stringKey: string, value: string) => mutate({ stringKey, value }), [mutate]);

    return { data, defaults, index, translations, savedKey, reload, saveTranslation };
}
