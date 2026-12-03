// Class recipes of the drive-folder screens: the app's neutral controls, at the touch size where it matters
// (44 px rows and buttons on a coarse pointer). Theme variables only; colour lives in the file-type mark alone.

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-primary)]';

/** The one primary action of a screen: ink fill. */
export const PRIMARY_ACTION = `inline-flex items-center justify-center gap-1.5 min-h-9 pointer-coarse:min-h-11 px-3.5 rounded-lg text-[13px] font-medium bg-[var(--ui-primary)] text-[var(--ui-on-primary)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS}`;

/** A secondary action: white with a neutral border. */
export const SECONDARY_ACTION = `inline-flex items-center justify-center gap-1.5 min-h-9 pointer-coarse:min-h-11 px-3 rounded-lg text-[13px] font-medium border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--item-hover-bg)] disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS}`;

/** A quiet text action inside a line or a note. */
export const QUIET_ACTION = `inline-flex items-center gap-1 min-h-8 pointer-coarse:min-h-11 px-2 -mx-1 rounded-md text-[13px] font-medium text-[var(--text-primary)] underline underline-offset-2 decoration-[var(--border-default)] hover:decoration-[var(--text-primary)] ${FOCUS}`;

/** An icon button with a visible hit area of 36 px (44 px on touch). */
export const ICON_ACTION = `inline-flex items-center justify-center size-9 pointer-coarse:size-11 shrink-0 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--item-hover-bg)] disabled:opacity-40 ${FOCUS}`;

/** A row that is one button: at least 48 px, 56 on touch. */
export const ROW_BUTTON = `flex w-full items-center gap-3 min-h-12 pointer-coarse:min-h-14 px-2 rounded-lg text-left hover:bg-[var(--ui-bg-subtle)] disabled:cursor-default disabled:hover:bg-transparent ${FOCUS}`;

export const TEXT_INPUT = `w-full min-h-9 pointer-coarse:min-h-11 px-3 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] ${FOCUS}`;

export const FIELD_LABEL = 'block text-[12.5px] font-medium text-[var(--text-secondary)] mb-1';

export const HINT_TEXT = 'm-0 mt-1 text-[12px] leading-snug text-[var(--text-tertiary)]';

export const SECTION_HEADING = 'm-0 text-[14px] font-semibold text-[var(--text-primary)]';
