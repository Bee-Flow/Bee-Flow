// The templates of the tab: the library rows the page listed, the built-in ones and the person's Word templates,
// narrowed by the search text and the output chip, in the order chosen, in their sections, and the counts on the chips.

import { useOptionalSession } from '@/authedApp/SessionContext';
import { mayUseWordTemplates, useWordTemplates } from '@/api/queries/wordTemplates';
import { useStarters } from '../documentQueries';
import type { LibraryListProps } from '../library/LibraryList';
import { narrowTemplates, outputCounts, sortTemplates, templateItems, templateSections, type TemplateOutput, type TemplateSort } from './templateOutputs';

interface ListInput {
    list: LibraryListProps;
    locale: string;
    query: string;
    sort: TemplateSort;
    output: TemplateOutput | null;
    /** Off while the tab shows the text blocks: the library rows are text blocks then, and nothing else is asked. */
    enabled: boolean;
}

export function useTemplateList({ list, locale, query, sort, output, enabled }: ListInput) {
    // Word templates are behind the templates beta feature and the ENABLE_TEMPLATES switch.
    const wordOn = mayUseWordTemplates(useOptionalSession()?.user);
    const starters = useStarters(locale, enabled);
    const word = useWordTemplates(wordOn && enabled);
    const items = templateItems({
        rows: enabled && list.status === 'ok' ? list.rows : [],
        starters: enabled ? starters.data ?? [] : [],
        word: enabled && wordOn ? word.data ?? [] : [],
    });
    const searched = query.trim();
    const found = narrowTemplates(items, { query: searched });
    const shown = sortTemplates(narrowTemplates(found, { output }), sort);
    return {
        wordOn, word, searched,
        /** The chips' counts: what the search found, per output; none while the text blocks are shown. */
        counts: enabled ? outputCounts(found) : null,
        sections: templateSections(shown),
        loading: enabled && (list.status === 'loading' || starters.isPending || (wordOn && word.isPending)),
    };
}

export type TemplateList = ReturnType<typeof useTemplateList>;
