import { Database } from 'lucide-react';
import { useContext } from 'react';
import { QueryClientContext, useQuery } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import { apiJson } from '@/api/typedRequest';
import { collabApi } from './collabApi';
import type { BuildPerson, PartRevisions } from './collabApi';
import { sayMsg } from '../tests/sayMsg';
import type { Msg } from '../tests/sayMsg';

/**
 * The data model lines of "What changes" in the publication dialog (the `dataModel` section of the
 * check before publication: a changed measure or recipe, wider access), each with the people who
 * changed that object since the live publication. The section names its objects by part key; the
 * parts route reads who changed each one from the saves since then (?authors=publication), and
 * where it has no answer the revision of the part says who saved it last. The names come from the
 * app's builders.
 */

/** `msg`: the line as a key with values, said in the person's language; `text` is its English. */
interface ModelChange { area: string; id: string; change: string; text: string; msg?: Msg }
interface PreviewWithSections { impact?: { sections?: Record<string, ModelChange[]> } }

/**
 * The lines of the section, each with the names of who changed its object since the publication
 * (`authors`), else of who last saved it; null when unknown.
 */
export function linesByWhom(lines: ModelChange[], parts: PartRevisions, people: BuildPerson[], authors: Record<string, string[]> = {}): Array<ModelChange & { by: string | null }> {
    const nameOf = (userId: string): string => {
        const person = people.find((p) => p.userId === userId);
        return person ? (person.name || person.email || userId) : userId;
    };
    return lines.map((line) => {
        const ids = authors[line.id]?.length ? authors[line.id] : [parts[line.id]?.by].filter((x): x is string => !!x);
        return { ...line, by: ids.length ? ids.map(nameOf).join(', ') : null };
    });
}

/** Rendered only under the app's data layer (a dialog mounted on its own has none, and shows the rest). */
export default function ModelChangesByWhom({ appId }: { appId: string }) {
    return useContext(QueryClientContext) ? <ModelChangesList appId={appId} /> : null;
}

function ModelChangesList({ appId }: { appId: string }) {
    const { t } = useTranslation();
    const preview = useQuery({
        queryKey: ['studio-app-golive-sections', appId],
        queryFn: () => apiJson<'GET /api/studio-apps/{id}/golive', PreviewWithSections>('GET /api/studio-apps/{id}/golive', { params: { id: appId } }),
        retry: false, staleTime: 10_000,
    });
    const parts = useQuery({ queryKey: ['studio-app-model-parts', appId, 'authors'], queryFn: () => collabApi.getModelParts(appId, { authors: 'publication' }), retry: false, staleTime: 10_000 });
    const builders = useQuery({ queryKey: ['studio-app-builders', appId], queryFn: () => collabApi.listBuilders(appId), retry: false, staleTime: 30_000 });
    const lines = preview.data?.impact?.sections?.dataModel ?? [];
    if (!lines.length) return null;
    const shown = linesByWhom(lines, parts.data?.parts ?? {}, builders.data?.people ?? [], parts.data?.authors ?? {});
    return (
        <section className="mt-4 flex flex-col gap-1.5" aria-label={t('studio_builders.model_changes', 'Changes to the data model')}>
            <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                <Database className="h-3.5 w-3.5" aria-hidden="true" />
                {t('studio_builders.model_changes', 'Changes to the data model')}
            </h4>
            <ul className="flex flex-col gap-1">
                {shown.map((line) => (
                    <li key={`${line.id}:${line.text}`} className="text-sm text-[var(--text-primary)]">
                        {sayMsg(t, line.msg, line.text)}
                        {line.by ? <span className="text-xs text-[var(--text-tertiary)]"> {t('studio_builders.changed_by_line', '(by {name})', { name: line.by })}</span> : null}
                    </li>
                ))}
            </ul>
        </section>
    );
}
