// The templates of the tab in their groups: the library rows the page listed, the built-in ones and the person's Word
// templates, narrowed by the page's filter field (or, on a long list, the tab's own search and output chip), and
// which groups show.

import { useState } from 'react';
import { useOptionalSession } from '@/authedApp/SessionContext';
import { useWordTemplates, type WordTemplate } from '@/api/queries/wordTemplates';
import { useStarters, type Starter } from '../documentQueries';
import type { LibraryListProps } from '../library/LibraryList';
import { groupTemplates, LONG_LIST, shownOutputs, templateItems, type TemplateOutput } from './templateOutputs';

type Query<T> = { data?: T; isPending: boolean };

/** What goes into the groups: nothing of the built-ins and Word templates while another filter is set. */
function sourcesOf(list: LibraryListProps, starters: Query<Starter[]>, word: Query<WordTemplate[]>, { outside, wordOn }: { outside: boolean; wordOn: boolean }) {
    return {
        items: templateItems({
            rows: list.status === 'ok' ? list.rows : [],
            starters: outside ? [] : starters.data ?? [],
            word: outside || !wordOn ? [] : word.data ?? [],
        }),
        loading: list.status === 'loading' || (!outside && (starters.isPending || (wordOn && word.isPending))),
    };
}

export function useTemplateGroups({ list, locale, builtInQuery }: { list: LibraryListProps; locale: string; builtInQuery: string | null }) {
    // An operator can switch the Word templates off for the whole server (ENABLE_TEMPLATES=false).
    const wordOn = useOptionalSession()?.user?.featureFlags?.templates !== false;
    // Another filter of the page (category, folder) is set: the built-ins and the Word templates have none of those.
    const outside = builtInQuery === null;
    const starters = useStarters(locale, !outside);
    const word = useWordTemplates(wordOn && !outside);
    const [query, setQuery] = useState('');
    const [output, setOutput] = useState<TemplateOutput | null>(null);
    const { items, loading } = sourcesOf(list, starters, word, { outside, wordOn });
    const long = items.length >= LONG_LIST;
    const own = long ? query.trim() : '';
    const chosen = long ? output : null;
    const groups = groupTemplates(items, { query: own || (builtInQuery ?? ''), output: chosen });
    const canAdd: Record<TemplateOutput, boolean> = { pdf: true, word: wordOn, pptx: true };
    const narrowed = !!own || !!chosen || list.filtered;
    return {
        items, groups, long, narrowed, loading, canAdd, word,
        shown: shownOutputs(groups, { canAdd, narrowed }),
        query, setQuery, output, setOutput,
        searched: own || builtInQuery || '',
        clear: () => { setQuery(''); setOutput(null); },
    };
}
