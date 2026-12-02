// The Library of a project: everything the project works with, in one place, in two parts that say how they differ.
//   Documents          what the team works on together (documents, notebooks, spreadsheets), opened and edited here
//   Reference for Bee  what Bee looks things up in and nobody edits here (reference files, linked knowledge bases)
// Bee can read both. Each part uses its own item route so project links, browser history and editor Back agree.

import { useEffect, useRef } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import DocumentsTab from './DocumentsTab';
import ReferenceSection from './ReferenceSection';
import { rememberLibraryOrigin } from './libraryOrigin';
import type { ContentTabProps } from './types';

export type LibraryPart = 'documents' | 'reference';
const LIBRARY_ROUTES = { all: 'library', documents: 'documents', reference: 'knowledge' } as const;

export interface LibraryTabProps extends ContentTabProps {
    part?: LibraryPart | null;
    onOpenTab: NonNullable<ContentTabProps['onOpenTab']>;
}

export default function LibraryTab(props: LibraryTabProps) {
    const { part = null, sub, onOpenTab } = props;
    const { t } = useTranslation();
    const show = part ?? 'all';
    const reference = useRef<HTMLDivElement>(null);
    // An item opened from here comes back here: to everything, or to the documents only.
    const openTab: LibraryTabProps['onOpenTab'] = (tab, id) => {
        if (id) rememberLibraryOrigin(props.projectId, part === 'documents' ? 'documents' : 'library');
        onOpenTab(tab, id);
    };
    // A reference file opens above the list, which may have been scrolled down.
    useEffect(() => {
        if (part === 'reference' && sub) reference.current?.scrollIntoView?.({ block: 'start' });
    }, [part, sub]);
    // The address of a document in the Library (/library/<id>) opens that document.
    if (!part && sub) return <DocumentsTab {...props} onOpenSub={(id) => (id ? onOpenTab('documents', id) : onOpenTab('library', null))} />;
    return (
        <div className="flex flex-col gap-6" data-testid="project-library-tab">
            {/* The tab names the Library: its row starts where every other tab's toolbar does. */}
            <div className="flex flex-wrap items-center gap-3">
                <SegmentedControl label={t('project_work.library.show', 'Show')} value={show} onChange={(next) => onOpenTab(LIBRARY_ROUTES[next])}
                    options={[
                        { id: 'all', label: t('project_work.library.show_all', 'All') },
                        { id: 'documents', label: t('project_work.library.documents_title', 'Documents') },
                        { id: 'reference', label: t('project_work.library.reference_title', 'Reference for Bee') },
                    ]} />
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('project_work.library.intro', 'Everything this project works with. Bee can read all of it.')}
                </p>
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
                    <DocumentsTab {...props} sub={null} onOpenSub={(id) => openTab('documents', id)} onOpenTab={openTab} intent={part === 'documents' ? props.intent : null} inLibrary />
                </section>
            )}
            {show !== 'documents' && (
                <div ref={reference} className="scroll-mt-4">
                    <ReferenceSection {...props} sub={part === 'reference' ? sub : null} onOpenSub={(id) => onOpenTab('knowledge', id)} intent={part === 'reference' ? props.intent : null} />
                </div>
            )}
        </div>
    );
}
