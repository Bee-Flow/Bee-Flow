// What every row of the overview shares: the columns Type, Where and Changed on a wide list (the list is a size
// container, OverviewList), their cells, and the quiet line under the name, which on a narrow list says the type and
// when instead of where the row came from.
import type { ReactNode } from 'react';
import { cx, TEXT_XS } from '@/ui/cx';

/** The columns on a wide list; the list is a size container (OverviewList). */
export const COLUMNS = 'hidden shrink-0 grid-cols-[140px_170px_120px] items-center gap-3 @[720px]:grid';
export const CELL = cx('min-w-0 truncate text-[var(--ui-text-muted)]', TEXT_XS);
export const QUIET = cx('flex min-w-0 items-center gap-1 truncate text-[var(--ui-text-muted)]', TEXT_XS);

/** On a narrow list: the type and when, in the line under the name; on a wide one: where it came from. */
export function UnderName({ narrow, wide }: { narrow: string; wide: ReactNode }) {
    return (
        <div className={QUIET}>
            <span className="truncate @[720px]:hidden">{narrow}</span>
            <span className="hidden min-w-0 truncate @[720px]:inline">{wide}</span>
        </div>
    );
}
