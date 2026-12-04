import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/** The name in a ranked row (a page, a source, an event): 14 px in the ink. */
export const ROW_LABEL = cx('text-[var(--ui-text)]', TEXT_MD);

/** The number in a ranked row: 14 px medium, tabular. */
export const ROW_VALUE = cx('shrink-0 font-medium tabular-nums text-[var(--ui-text)]', TEXT_MD);

/** A ranked row that filters the dashboard: the whole row is the button. */
export const DRILL_ROW = cx('block w-full cursor-pointer rounded-[var(--ui-radius-sm)] bg-transparent p-0 text-left hover:bg-[var(--ui-bg-hover)]', FOCUS_RING);

/** A heading inside the dashboard (a card's title, a block of a section): 16 px semibold. */
export const HEADING = 'm-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]';

/** A quiet label over a group (a composition strip, a list inside a card): sentence case, 13 px medium, subtle. */
export const GROUP_LABEL = cx('font-medium text-[var(--ui-text-subtle)]', TEXT_SM);

/** A hint under a control or a chart: 13 px, muted. */
export const HINT = cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM);

/** Meta beside a value (a count, a time, a share): 12 px, muted. */
export const META = cx('text-[var(--ui-text-muted)]', TEXT_XS);
