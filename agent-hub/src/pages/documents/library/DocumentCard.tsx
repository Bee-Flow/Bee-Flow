// One document as a card, wherever documents are listed (the library's grid, a project's Documents tab):
// a picture of the document itself (DocThumbnail) on a rounded tile that lifts under the pointer, and
// under it, without a frame around the whole, the type's coloured badge, the name and its quiet lines. What a place adds sits around that: a box for filing (top left), a menu (top right),
// tags and markers under the lines. A card with nothing to open (the archive) is no button.

import { useId, type ReactNode } from 'react';
import { cx, FOCUS_RING, TEXT_MD, TEXT_XS } from '@/ui/cx';
import DocThumbnail, { type ThumbnailRow } from './DocThumbnail';
import { docTypeLook } from './docTypeLook';

/** The grid the cards sit in: as many columns as fit, none narrower than a readable card. */
export const CARD_GRID = 'm-0 grid list-none grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-5 gap-y-6 p-0';

export interface DocumentCardProps {
    /** What the picture and the badge are drawn from. */
    row: ThumbnailRow;
    title: string;
    wrapTitle?: boolean;
    /** The quiet lines under the name: the first in the muted colour, the rest fainter. */
    lines: string[];
    selected?: boolean;
    onOpen?: () => void;
    /** On the picture's top left, outside the card's button: the box for filing, who is looking, a folder button. */
    overlay?: ReactNode;
    /** The row menu, on the picture's top right (shows on hover). */
    menu?: ReactNode;
    /** Under the lines: categories, "Template", markers. */
    tags?: ReactNode;
    testId: string;
}

export default function DocumentCard({ row, title, wrapTitle = false, lines, selected = false, onOpen, overlay, menu, tags, testId }: DocumentCardProps) {
    const metaId = useId();
    const look = docTypeLook(row);
    const Icon = look.icon;
    const shell = cx(
        'flex h-full w-full min-w-0 flex-col rounded-[var(--ui-radius-lg)] text-left',
        onOpen && 'cursor-pointer',
        onOpen && FOCUS_RING,
    );
    // The picture's tile: it lifts under the pointer; a selected card wears a ring of the ink.
    const tile = cx(
        'block overflow-hidden rounded-[var(--ui-radius-lg)] transition duration-[var(--ui-motion-base)] motion-reduce:transition-none',
        selected && 'outline-2 outline-offset-2 outline-[var(--ui-text)]',
        onOpen && 'group-hover/card:-translate-y-0.5 group-hover/card:shadow-[0_8px_20px_rgba(27,26,23,.14)]',
    );
    const [first, ...rest] = lines.filter(Boolean);
    const body = (
        <>
            <span className={tile} data-selected={selected || undefined}><DocThumbnail row={row} /></span>
            <span className="flex min-w-0 items-start gap-2.5 px-0.5 pt-2.5">
                <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-[var(--ui-radius-sm)] ${look.tint}`} aria-hidden="true">
                    <Icon className={`size-4 ${look.ink}`} strokeWidth={2} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={cx(wrapTitle ? 'wrap-anywhere' : 'truncate', 'font-medium text-[var(--ui-text)]', TEXT_MD)} title={title}>{title}</span>
                    <span id={metaId} className="flex min-w-0 flex-col">
                        {first && <span className={cx('line-clamp-2 text-[var(--ui-text-muted)]', TEXT_XS)}>{first}</span>}
                        {rest.map((line) => <span key={line} className={cx('truncate text-[var(--ui-text-subtle)]', TEXT_XS)}>{line}</span>)}
                    </span>
                    {tags && <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1">{tags}</span>}
                </span>
            </span>
        </>
    );
    return (
        <li className="group/card relative min-w-0" data-testid={testId}>
            {onOpen
                ? <button type="button" onClick={onOpen} aria-label={title} aria-describedby={metaId} className={shell}>{body}</button>
                : <div className={shell}>{body}</div>}
            {overlay}
            {menu && (
                <span className="absolute right-2 top-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)] opacity-0 shadow-[0_1px_2px_rgba(16,24,40,.12)] transition-opacity focus-within:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100">
                    {menu}
                </span>
            )}
        </li>
    );
}

/** The grid while the first page loads: cards of the same size, so nothing jumps. */
export function CardGridSkeleton({ label }: { label: string }) {
    return (
        <ul className={CARD_GRID} role="status" aria-label={label}>
            {[0, 1, 2, 3, 4, 5].map((i) => (
                <li key={i}>
                    <span className="block aspect-[4/3] animate-pulse rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)]" />
                    <span className="block h-[52px]" />
                </li>
            ))}
        </ul>
    );
}
