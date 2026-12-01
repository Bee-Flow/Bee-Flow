// The kinds of documents in a project, named as in the library, and the chips that filter on them.

import type { ProjectDocument, ProjectNotebook } from '@/api/queries/projectContent';
import useTranslation from '@/hooks/useTranslation';
import { FilterChip } from '@/ui/FilterChip';

export type DocKind = 'all' | 'page' | 'spreadsheet' | 'designed' | 'presentation' | 'notebook';

const PLAIN_KINDS: ReadonlySet<string> = new Set(['page', 'spreadsheet', 'presentation']);
/** A document's kind, as in the library: everything laid out with fields (a quote, a letter) is a customer document. */
export const kindOfDoc = (doc: ProjectDocument): Exclude<DocKind, 'all' | 'notebook'> => (PLAIN_KINDS.has(doc.docType || '') ? doc.docType as 'page' : 'designed');

/** The Kind filter: the kinds there are here, named as in the library (a chosen one stays, so it can be let go of). */
export function KindFilter({ value, onChange, present }: { value: DocKind; onChange: (k: DocKind) => void; present: ReadonlySet<DocKind> }) {
    const { t } = useTranslation();
    const kinds: Array<{ id: Exclude<DocKind, 'all'>; label: string }> = [
        { id: 'page', label: t('documents_library.kind.pages', 'Pages') },
        { id: 'spreadsheet', label: t('documents.sheet.type_filter', 'Spreadsheets') },
        { id: 'designed', label: t('doc_gallery.type_filter_customer', 'Customer documents') },
        { id: 'presentation', label: t('documents.library.type_presentations', 'Presentations') },
        { id: 'notebook', label: t('documents.notebook.type_filter', 'Notebooks') },
    ];
    const shown = kinds.filter((k) => present.has(k.id) || value === k.id);
    if (shown.length < 2 && value === 'all') return null;
    return (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('project_frame.kind.label', 'Kind')} data-testid="documents-kind">
            {shown.map((k) => <FilterChip key={k.id} label={k.label} selected={value === k.id} onChange={(on) => onChange(on ? k.id : 'all')} />)}
        </div>
    );
}

/** Which kinds of documents there are here, for the Kind filter. */
export function kindsPresent(documents: ProjectDocument[], notebooks: ProjectNotebook[]): ReadonlySet<DocKind> {
    const kinds = new Set<DocKind>(documents.map(kindOfDoc));
    if (notebooks.length) kinds.add('notebook');
    return kinds;
}
