// What every row of the overview shares: the columns Where and Changed on a wide list (the list is a size container,
// OverviewList), their cells, the room of the menu and of the box that ticks a row on a touch screen, and the quiet
// line under the name, which on a narrow list says when instead of where the row came from. The type is the glyph and
// the name's extension, not a column. The columns are narrow (a word or two, cut with the whole text on hover): the
// name has the room.
import type { ReactNode } from 'react';
import { cx, TEXT_XS } from '@/ui/cx';

/** The columns on a wide list; the list is a size container (OverviewList). */
export const COLUMNS = 'hidden shrink-0 grid-cols-[144px_112px] items-center gap-3 @[720px]:grid';
export const CELL = cx('min-w-0 truncate text-[var(--ui-text-muted)]', TEXT_XS);
/** The room of a row's menu button, kept by a row without a menu and by the column headings. */
export const MENU_SLOT = 'size-9 shrink-0 pointer-coarse:size-11';
/** The room of the box that ticks a row: beside the glyph on a touch screen only (on a mouse it takes the glyph's place). */
export const BOX_SLOT = 'hidden w-[13px] shrink-0 pointer-coarse:block';
export const QUIET = cx('flex min-w-0 items-center gap-1 truncate text-[var(--ui-text-muted)]', TEXT_XS);

/** On a narrow list: when (and a Bee Flow kind's name), in the line under the name; on a wide one: where it came from. */
export function UnderName({ narrow, wide }: { narrow: string; wide: ReactNode }) {
    return (
        <div className={QUIET}>
            <span className="truncate @[720px]:hidden">{narrow}</span>
            <span className="hidden min-w-0 truncate @[720px]:inline">{wide}</span>
        </div>
    );
}
