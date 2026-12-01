// The Library of a project: everything the project works with, in one place, in two parts that say how they differ.
//   Documents          what the team works on together (documents, notebooks, spreadsheets), opened and edited here
//   Reference for Bee  what Bee looks things up in and nobody edits here (reference files, linked knowledge bases)
// Bee can read both. A filter shows one part; the old addresses (`documents`, `knowledge`) open the Library on
// their own part, and a document opened from it still fills the page (./DocumentsTab.tsx).

import { useEffect, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { cx, TEXT_MD } from '@/ui/cx';
import DocumentsTab from './DocumentsTab';
import ReferenceSection from './ReferenceSection';
import type { ContentTabProps } from './types';

export type LibraryPart = 'documents' | 'reference';
type Show = 'all' | LibraryPart;

export default function LibraryTab(props: ContentTabProps & { part?: LibraryPart | null }) {
    const { part = null, sub } = props;
    const { t } = useTranslation();
    const [show, setShow] = useState<Show>('all');
    const reference = useRef<HTMLDivElement>(null);
    // Arriving for the reference part (a link to a file, "Add reference files" elsewhere): it is scrolled into view.
    useEffect(() => {
        if (part === 'reference') reference.current?.scrollIntoView?.({ block: 'start' });
    }, [part, sub]);
    return (
        <div className="flex flex-col gap-10" data-testid="project-library-tab">
            <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-0 flex-1">
                    <p className="m-0 text-[length:var(--ui-text-xl)] font-semibold leading-[var(--ui-leading-xl)] text-[var(--ui-text)]">
                        {t('project_work.library.title', 'Library')}
                    </p>
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('project_work.library.intro', 'Everything this project works with. Bee can read all of it.')}
                    </p>
                </div>
                <SegmentedControl label={t('project_work.library.show', 'Show')} value={show} onChange={setShow}
                    options={[
                        { id: 'all', label: t('project_work.library.show_all', 'All') },
                        { id: 'documents', label: t('project_work.library.documents_title', 'Documents') },
                        { id: 'reference', label: t('project_work.library.reference_title', 'Reference for Bee') },
                    ]} />
            </div>
            {show !== 'reference' && (
                <section aria-label={t('project_work.library.documents_title', 'Documents')} className="flex flex-col gap-3" data-testid="project-library-documents">
                    <div>
                        <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                            {t('project_work.library.documents_title', 'Documents')}
                        </h2>
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                            {t('project_work.library.documents_desc', 'What you work on together: documents, notebooks and spreadsheets. Everyone in the project can open them.')}
                        </p>
                    </div>
                    <DocumentsTab {...props} sub={null} intent={part === 'documents' ? props.intent : null} inLibrary />
                </section>
            )}
            {show !== 'documents' && (
                <div ref={reference} className="scroll-mt-4">
                    <ReferenceSection {...props} sub={part === 'reference' ? sub : null} intent={part === 'reference' ? props.intent : null} />
                </div>
            )}
        </div>
    );
}
