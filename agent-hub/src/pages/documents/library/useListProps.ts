// What every list of the library is handed: its rows, the people, and what a row can do.

import type { LibraryRow } from '../documentQueries';
import type { LibraryListProps } from './LibraryList';
import type useDocumentDialogs from './useDocumentDialogs';
import type { useLibraryActions } from './useLibrary';
import type { LibraryPageState } from './useLibraryPage';

/** Which of the running actions is busy with which row. */
function busyRow(actions: ReturnType<typeof useLibraryActions>): string | null {
    for (const m of [actions.duplicate, actions.archive, actions.unarchive, actions.archiveNotebook, actions.unarchiveNotebook, actions.deleteNotebook, actions.deleteForGood]) if (m.isPending) return String(m.variables || '');
    return null;
}

const isNarrowed = (f: LibraryPageState['f']) => [f.query, f.category, f.visibility, f.format].some(Boolean);

/** What the list holds now, and whether it is still loading or could not be read. */
function listState(list: LibraryPageState['list']): Pick<LibraryListProps, 'rows' | 'people' | 'status' | 'refreshing'> {
    const failed = list.isError && !list.data;
    return {
        rows: list.data?.documents || [], people: list.data?.people || {}, refreshing: list.isFetching && !list.isPending,
        status: failed ? 'error' : list.isPending ? 'loading' : 'ok',
    };
}

/** What every list of the library gets: its rows, the people, and what a row can do (useDocumentDialogs does it). */
export function useListProps(p: LibraryPageState, acts: ReturnType<typeof useDocumentDialogs>['acts'], { onOpen, onCreate, onExport, onFile }: {
    onOpen: (row: LibraryRow) => void; onCreate: () => void; onExport: (row: LibraryRow) => void; onFile: (row: LibraryRow) => void;
}): LibraryListProps {
    const { f, list, actions } = p;
    const narrowed = isNarrowed(f);
    return {
        ...listState(list), folders: p.folders.data, currentUserId: p.me.data?.id || null, spreadsheets: p.spreadsheets, orgAdmin: p.orgAdmin,
        view: f.kind,
        archivedView: f.archived, filtered: narrowed || f.folderId !== undefined, emptyFolder: !narrowed && !!f.folderId && f.kind === 'document',
        selection: p.selection, onSelect: p.setSelection, busyId: busyRow(actions),
        sort: f.sort, onSort: f.setSort,
        onFile, onOpen, onRetry: () => list.refetch(), onCreate, onExport,
        onShare: acts.share, onRename: acts.rename, onMove: acts.move, onDuplicate: acts.copy,
        onArchive: acts.archive, onUnarchive: acts.restore, onDeleteForGood: acts.deleteForGood,
    };
}
