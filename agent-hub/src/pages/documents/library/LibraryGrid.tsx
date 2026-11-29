// The library as a grid of cards (Tom, 2026-11-29: "it is unclear which document is which"): each card
// a picture of the document itself (DocThumbnail: the first page, the first slide, the first cells),
// under it the type's coloured badge, the name, and two quiet lines (what it is and when it changed;
// where it lives and whose it is). The box for filing and the row menu sit on the picture and show on
// hover, as on the rows. In the archive a card does not open; its menu restores it.

import { useId } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Menu } from '@/ui/Menu';
import type { LibraryRow } from '../documentQueries';
import DocThumbnail from './DocThumbnail';
import { docTypeLook } from './docTypeLook';
import type { LibraryListProps } from './LibraryList';
import { CategoryChips, KindLabel, useRowActions, useRowMetaParts, type Ask } from './libraryRowParts';

const GRID = 'm-0 grid list-none grid-cols-[repeat(auto-fill,minmax(184px,1fr))] gap-4 p-0';

/** The card's two lines under the name: kind · sources · when · edited by, then home · owner · folder. */
function useCardLines(row: LibraryRow, props: LibraryListProps): [string, string] {
    const m = useRowMetaParts(row, props);
    return [
        [m.type, m.sources, m.when, m.edited].filter(Boolean).join(' · '),
        [m.home, m.owner, m.folder].filter(Boolean).join(' · '),
    ];
}

/** In the archive whether it is a template or a text block, and its categories; nothing without either. */
function CardTags({ row, archived }: { row: LibraryRow; archived: boolean }) {
    if (!archived && !row.categories?.length) return null;
    return (
        <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
            {archived && <KindLabel row={row} />}
            <CategoryChips categories={row.categories} />
        </span>
    );
}

function DocCard({ row, props, onAsk }: { row: LibraryRow; props: LibraryListProps; onAsk: Ask }) {
    const { t } = useTranslation();
    const metaId = useId();
    const [what, where] = useCardLines(row, props);
    const actions = useRowActions(row, props, onAsk);
    const selected = props.selection.includes(row.id);
    const selectable = !props.archivedView && !row.managed && row.userId === props.currentUserId;
    const look = docTypeLook(row);
    const Icon = look.icon;
    const open = props.archivedView ? undefined : () => props.onOpen(row);
    const shell = cx(
        'flex h-full w-full min-w-0 flex-col overflow-hidden rounded-[var(--ui-radius-lg)] border bg-[var(--ui-bg-surface)] text-left transition-colors',
        selected ? 'border-[var(--ui-text)]' : 'border-[var(--ui-border)]',
        open && 'cursor-pointer hover:border-[var(--ui-border-strong)]',
        open && FOCUS_RING,
    );
    const body = (
        <>
            <DocThumbnail row={row} live={!props.archivedView} />
            <span className="flex min-w-0 items-start gap-2.5 border-t border-[var(--ui-border)] p-3">
                <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] ${look.tint}`} aria-hidden="true">
                    <Icon className={`size-4 ${look.ink}`} strokeWidth={2} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={cx('line-clamp-2 font-medium text-[var(--ui-text)]', TEXT_SM)}>{row.name}</span>
                    <span id={metaId} className="flex min-w-0 flex-col">
                        <span className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{what}</span>
                        <span className={cx('truncate text-[var(--ui-text-subtle)]', TEXT_XS)}>{where}</span>
                    </span>
                    <CardTags row={row} archived={props.archivedView} />
                </span>
            </span>
        </>
    );
    return (
        <li className="group/card relative min-w-0" data-testid={`library-row-${row.id}`}>
            {open
                ? <button type="button" onClick={open} aria-label={row.name} aria-describedby={metaId} className={shell}>{body}</button>
                : <div className={shell}>{body}</div>}
            {selectable && (
                // The box for bulk actions shows on hover, and stays while anything is selected.
                <input type="checkbox" checked={selected} aria-label={t('documents.library.select', 'Select {name}', { name: row.name })}
                    className={cx('absolute left-2.5 top-2.5 size-4', !props.selection.length && 'opacity-0 focus:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100')}
                    onChange={(e) => props.onSelect(e.target.checked ? [...props.selection, row.id] : props.selection.filter((x) => x !== row.id))} />
            )}
            {actions.length > 0 && (
                <span className="absolute right-2 top-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)] opacity-0 shadow-[0_1px_2px_rgba(16,24,40,.12)] transition-opacity focus-within:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100">
                    <Menu items={actions} label={t('doc_redesign.row.actions', 'Actions for {name}', { name: row.name })} />
                </span>
            )}
        </li>
    );
}

/** The grid while the first page loads: cards of the same size, so nothing jumps. */
export function GridSkeleton({ label }: { label: string }) {
    return (
        <ul className={GRID} role="status" aria-label={label}>
            {[0, 1, 2, 3, 4, 5].map((i) => (
                <li key={i} className="overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
                    <span className="block aspect-[4/3] animate-pulse bg-[var(--ui-bg-subtle)]" />
                    <span className="block h-[68px]" />
                </li>
            ))}
        </ul>
    );
}

export default function LibraryGrid({ props, onAsk }: { props: LibraryListProps; onAsk: Ask }) {
    return (
        <ul className={cx(GRID, 'transition-opacity', props.refreshing && 'opacity-60')} aria-busy={props.refreshing || undefined} data-testid="library-grid">
            {props.rows.map((row) => <DocCard key={row.id} row={row} props={props} onAsk={onAsk} />)}
        </ul>
    );
}
