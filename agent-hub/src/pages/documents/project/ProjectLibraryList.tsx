// A project's Library on the Documents overview's own rows: each document, file and notebook as the overview draws
// it (the type glyph, a file's versions, where it came from, who added it, when), grouped by when it changed, a file
// opened on the right in the chat's file panel with the one "Ask Bee", and the project's own menu on each row (the
// document menu with its pins). The list is what the tab hands in, already narrowed (folder, type, search); the
// column headings order it here, as on the Documents page (the project's list is loaded whole). The file open on the
// right is in the address, so Back closes it and stays in the Library.
import { useMemo, useState } from 'react';
import type { ProjectDocument, ProjectNotebook } from '@/api/queries/projectContent';
import type { RowItem } from '@/components/projects/frame/ProjectItemRows';
import type { ItemPin } from '@/components/projects/frame/useItemPin';
import type { OverviewLayout } from '../overview/useOverviewFilters';
import { Pin } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useViewport } from '@/hooks/useViewport';
import type { MenuItem } from '@/ui/Menu';
import type { LibraryRow } from '../documentQueries';
import { compactBeside, openOnScreen, useLibraryLine, WithViewer } from '../overview/DocumentsOverview';
import OverviewGrid from '../overview/OverviewGrid';
import OverviewList, { sectionsOf } from '../overview/OverviewList';
import type { OverviewSort } from '../overview/useOverviewFilters';
import { libraryItem, type LibraryItem } from '../overview/overviewItems';
import type { RowContext } from '../overview/OverviewRow';
import { useFileViewer } from '../overview/useFileViewer';
import { useLibraryFileActs } from '../overview/useLibraryFileActs';
import { withFileItems } from '../overview/rowMenu';
import { newestFirst } from '../overview/rowGroups';

export interface ProjectLibraryListProps {
    projectId: string;
    me: string | null;
    rows: RowItem[];
    documents: ProjectDocument[];
    notebooks: ProjectNotebook[];
    menuOf: (row: RowItem) => MenuItem[];
    onOpen: (row: RowItem) => void;
    /** Open a document of the project by its id (the text made from a file). */
    onOpenSub: (id: string) => void;
    layout: OverviewLayout;
    pin: ItemPin;
}

/** A project row as a library row: the overview reads its type, its file facts and whose it is from it. */
function rowOf(r: RowItem, projectId: string, doc: ProjectDocument | undefined, notebook: ProjectNotebook | undefined): LibraryRow {
    return {
        id: r.id, name: r.title, docType: r.kind === 'notebook' ? 'notebook' : r.docType || doc?.docType || 'document',
        userId: doc?.userId ?? notebook?.userId ?? '', projectId, updatedAt: r.at ?? undefined, file: doc?.file, copyOf: doc?.copyOf ?? null,
    };
}

/** The project's items in the order chosen: by name, the newest or the oldest change first. */
function inOrder(items: LibraryItem[], sort: OverviewSort): LibraryItem[] {
    if (sort === 'name') return [...items].sort((a, b) => a.name.localeCompare(b.name));
    const newest = newestFirst(items);
    return sort === 'oldest' ? newest.reverse() : newest;
}

export default function ProjectLibraryList(props: ProjectLibraryListProps) {
    const { t } = useTranslation();
    const { projectId, me, rows, documents, notebooks } = props;
    const wide = useViewport().isDesktop;
    const viewer = useFileViewer();
    const files = useLibraryFileActs(viewer, props.onOpenSub);
    const libraryLine = useLibraryLine(me, {});
    const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
    const [sort, setSort] = useState<OverviewSort>('updated');
    const items = useMemo(() => {
        const docs = new Map(documents.map((d) => [d.id, d]));
        const nbs = new Map(notebooks.map((n) => [n.id, n]));
        return inOrder(rows.map((r) => libraryItem(rowOf(r, projectId, docs.get(r.id), nbs.get(r.id)))), sort);
    }, [rows, documents, notebooks, projectId, sort]);
    const row = (item: LibraryItem) => byId.get(item.id) as RowItem;
    const ctx: RowContext = {
        me, people: {}, query: '', acts: {}, rights: { me }, files, preview: viewer.openDocument, ...compactBeside(viewer, wide),
        onOpen: (item) => { if (item.source === 'library') props.onOpen(row(item)); },
        menuOf: (item) => (item.row.docType === 'file' ? withFileItems(props.menuOf(row(item)), item.row, files, t) : props.menuOf(row(item))),
        // Inside a project "where" is known: the column says who added it.
        whereOf: (item) => row(item).details.filter(Boolean).join(' · '),
        testIdOf: (item) => `project-${row(item).kind}-${item.id}`,
        trailingOf: (item) => (
            <>
                {props.pin.isPinned(row(item).kind, item.id) && <Pin className="size-3.5 shrink-0 text-[var(--ui-text-muted)]" role="img" aria-label={t('project_home.pinned', 'Pinned for everyone')} data-testid={`project-${row(item).kind}-pinned-${item.id}`} />}
                {row(item).unread && (
                    <span className="size-2 shrink-0 rounded-full bg-[var(--ui-accent)]" data-testid={`project-${row(item).kind}-unread-${item.id}`}>
                        <span className="sr-only">{t('documents.project.unread', 'Changed since you last looked')}</span>
                    </span>
                )}
                {row(item).trailing}
            </>
        ),
    };
    const sections = sectionsOf(items, sort !== 'name', t);
    const list = props.layout !== 'list' && !viewer.viewed ? <OverviewGrid sections={sections} ctx={ctx} small={props.layout === 'tiles'} /> : <OverviewList sections={sections} ctx={ctx} sort={{ value: sort, set: setSort }} whereHead={t('documents_library.column.owner', 'Owner')} />;
    return (
        <div data-testid="project-documents">
            <WithViewer viewer={viewer} wide={wide} libraryLine={libraryLine} onEdit={(item) => props.onOpen(row(item))}
                openById={(id) => openOnScreen(id, sections, ctx)}>{list}</WithViewer>
        </div>
    );
}
