// The class recipes the usage reports share, in the member GUI's dialect
// (ui/cx.ts and ui/tokens.css): one heading size per role, cards with a
// border and no shadow, tables with 14 px cells under quiet 12 px headers.
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/** A section heading inside a report (the page title is the frame's): 16 semibold. */
export const HEADING = cx('m-0 font-semibold text-[var(--ui-text)]', 'text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)]');

/** The title of a card inside a section: 14 semibold. */
export const CARD_TITLE = cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD);

/** A quiet group label (sentence case, never an uppercase eyebrow). */
export const LABEL = cx('m-0 font-medium text-[var(--ui-text-subtle)]', TEXT_SM);

/** A hint or secondary line. */
export const HINT = cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM);

/** Meta: counts, dates, the line under a name. */
export const META = cx('text-[var(--ui-text-muted)]', TEXT_XS);

/** A big figure of a KPI tile or hero. */
export const FIGURE = 'text-[28px] font-semibold leading-none tabular-nums text-[var(--ui-text)]';

/** A card: a 1 px border on the surface, no shadow. */
export const CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';

/** A padded card with its content in a column. */
export const PANEL_CARD = cx(CARD, 'flex flex-col gap-2 p-4');

/** A plain table on the tokens. */
export const TABLE = cx('w-full border-collapse', TEXT_MD);
export const TH = cx('whitespace-nowrap px-3 py-2 text-left font-medium text-[var(--ui-text-muted)]', TEXT_XS);
export const TH_R = `${TH} !text-right`;
export const TD = 'border-t border-[var(--ui-border)] px-3 py-2.5 align-middle text-[var(--ui-text)]';
export const TD_R = `${TD} whitespace-nowrap text-right tabular-nums`;
export const TD_MUTED = `${TD_R} !text-[var(--ui-text-muted)]`;
/** The second line of a cell (an owner, a source, a status). */
export const CELL_SUB = cx('block text-[var(--ui-text-muted)]', TEXT_XS);

/** A small neutral mark (a model, a tier, a count). */
export const BADGE = cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] px-2 py-0.5 font-medium text-[var(--ui-text-muted)]', TEXT_XS);
export const BADGE_WARN = cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] bg-[var(--ui-warning-soft)] px-2 py-0.5 font-medium text-[var(--ui-text)]', TEXT_XS);

/** A quiet notice on the subtle tint (the names-hidden / names-shown state of a list). */
export const NOTE_BOX = 'flex flex-wrap items-center gap-3 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] px-4 py-3';
export const NOTE_TITLE = cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD);
export const NOTE_DETAIL = cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM);
export const NOTE_ICON = 'size-4 shrink-0 text-[var(--ui-text-muted)]';

/** A skeleton block while a report loads. */
export const SKELETON = 'animate-pulse rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)]';
