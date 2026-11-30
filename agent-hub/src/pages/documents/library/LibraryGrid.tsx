// The library as a grid of cards (Tom, 2026-11-29: "it is unclear which document is which"): each card
// a picture of the document itself (DocumentCard), under it the type's coloured badge, the name, and two
// quiet lines (what it is and when it changed; where it lives and whose it is). The box for filing and
// the row menu sit on the picture and show on hover, as on the rows. In the archive a card does not
// open; its menu restores it.

import useTranslation from '@/hooks/useTranslation';
import { cx } from '@/ui/cx';
import { Menu } from '@/ui/Menu';
import type { LibraryRow } from '../documentQueries';
import DocumentCard, { CARD_GRID, CardGridSkeleton } from './DocumentCard';
import type { LibraryListProps } from './LibraryList';
import { CategoryChips, KindLabel, useRowActions, useRowMetaParts, type Ask } from './libraryRowParts';

/**
 * The card's one line under the name: its kind (the badge shows it, but only to the eye), its sources (a
 * notebook), when it changed, where it lives, whose it is and, when that was someone else, who edited it
 * last. Its folder is in the list view.
 */
function useCardLines(row: LibraryRow, props: LibraryListProps): string[] {
    const m = useRowMetaParts(row, props);
    return [[m.type, m.sources, m.when, m.home, m.owner, m.edited].filter(Boolean).join(' · ')];
}

/** In the archive whether it is a template or a text block, and its categories; nothing without either. */
function cardTags(row: LibraryRow, archived: boolean) {
    if (!archived && !row.categories?.length) return undefined;
    return (
        <>
            {archived && <KindLabel row={row} />}
            <CategoryChips categories={row.categories} />
        </>
    );
}

function DocCard({ row, props, onAsk }: { row: LibraryRow; props: LibraryListProps; onAsk: Ask }) {
    const { t } = useTranslation();
    const lines = useCardLines(row, props);
    const actions = useRowActions(row, props, onAsk);
    const selected = props.selection.includes(row.id);
    const selectable = !props.archivedView && !row.managed && row.userId === props.currentUserId;
    return (
        <DocumentCard row={row} title={row.name} lines={lines} selected={selected} testId={`library-row-${row.id}`}
            onOpen={props.archivedView ? undefined : () => props.onOpen(row)}
            tags={cardTags(row, props.archivedView)}
            overlay={selectable ? (
                // The box for bulk actions shows on hover, and stays while anything is selected.
                <input type="checkbox" checked={selected} aria-label={t('documents.library.select', 'Select {name}', { name: row.name })}
                    className={cx('absolute left-2.5 top-2.5 size-4', !props.selection.length && 'opacity-0 focus:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100')}
                    onChange={(e) => props.onSelect(e.target.checked ? [...props.selection, row.id] : props.selection.filter((x) => x !== row.id))} />
            ) : undefined}
            menu={actions.length ? <Menu items={actions} label={t('doc_redesign.row.actions', 'Actions for {name}', { name: row.name })} /> : undefined} />
    );
}

/** The grid while the first page loads. */
export function GridSkeleton({ label }: { label: string }) {
    return <CardGridSkeleton label={label} />;
}

export default function LibraryGrid({ props, onAsk }: { props: LibraryListProps; onAsk: Ask }) {
    return (
        <ul className={cx(CARD_GRID, 'transition-opacity', props.refreshing && 'opacity-60')} aria-busy={props.refreshing || undefined} data-testid="library-grid">
            {props.rows.map((row) => <DocCard key={row.id} row={row} props={props} onAsk={onAsk} />)}
        </ul>
    );
}
