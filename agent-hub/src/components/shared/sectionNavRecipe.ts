// The row recipe of SectionNav: the rows of the sidebar's menu
// (components/shell/sidebar/sidebarTokens), so an inner list beside a page
// (the Agents designer, Website analytics, Appearance) reads like the menu:
// 14 px labels, the current row a fill and nothing else (no raised card, no
// shadow, no bold beyond medium), the others on the hover veil. A list whose
// rows carry their own actions next to the row button cannot be a
// SectionNav, so it builds its rows from these.

import { ROW_ACTIVE, ROW_IDLE } from '@/components/shell/sidebar/sidebarTokens';
import { TEXT_MD } from '@/ui/cx';

/** The list: one scrolling row below md, a column from md. */
export const SECTION_NAV_LIST = 'flex flex-row gap-0.5 overflow-x-auto p-2 md:flex-col md:overflow-x-visible';
/** The row's surface: corners and the hover/current transition. */
export const SECTION_NAV_ROW_BOX = 'rounded-[var(--ui-radius-md)] transition-colors duration-[var(--ui-motion-fast)]';
/** The row's content: spacing and the 14 px label. */
export const SECTION_NAV_ROW_LABEL = `min-h-[34px] items-center gap-2.5 whitespace-nowrap px-2.5 py-1.5 text-left ${TEXT_MD} text-[var(--ui-text)]`;
export const SECTION_NAV_ROW_ACTIVE = `${ROW_ACTIVE} font-medium`;
export const SECTION_NAV_ROW_IDLE = ROW_IDLE;
