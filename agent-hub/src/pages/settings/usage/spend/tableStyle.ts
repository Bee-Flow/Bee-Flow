// Class strings the Spend tables share: the usage reports' recipes (../kitClasses)
// plus the expanding name cell and the total row.
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';

export { BADGE, BADGE_WARN, CARD, PANEL_CARD, TABLE, TD, TD_MUTED, TD_R, TH, TH_R } from '../kitClasses';

export const TFOOT = 'border-t-2 border-[var(--ui-border)] px-3 py-2.5 font-semibold text-[var(--ui-text)]';
/** The name cell that opens a row's detail or narrows the page: a button that reads as text. */
export const ROW_BTN = cx('inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-[var(--ui-radius-sm)] border-0 bg-transparent p-0 text-left text-[var(--ui-text)]', TEXT_MD, FOCUS_RING);
