// The labels of the reader's templates' fields (GET /api/studio-documents/templates, the same list the automation and
// app pickers read), so a template's card and its page on the right show a gap as "[Customer name]", as the server's
// PDF of a template prints it, and not as {{customer.name}}.

import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import { docKeys } from '../documentQueries';
import { fieldLabels, showGaps } from './templateOutputs';

/** At most this many templates are asked for their labels (the server's own limit). */
const LABELLED = 200;

const NONE: ReadonlyMap<string, string> = new Map();

/** The page's markup of one template with its gaps as labels; until the labels are in, its fields' paths as words. */
export function useTemplateLabels(enabled: boolean): (id: string) => (html: string) => string {
    const labels = useQuery({
        queryKey: [...docKeys.all, 'template-labels'],
        enabled,
        staleTime: 60_000,
        retry: false,
        queryFn: async () => {
            const body = (await apiJson('GET /api/studio-documents/templates', { query: { kind: 'template', limit: LABELLED } })) as { templates?: Array<{ id: string; parameters?: unknown[] }> };
            return new Map((body.templates ?? []).map((tpl) => [tpl.id, fieldLabels(tpl.parameters ?? [])]));
        },
    }).data;
    return (id) => (html) => showGaps(html, labels?.get(id) ?? NONE);
}
