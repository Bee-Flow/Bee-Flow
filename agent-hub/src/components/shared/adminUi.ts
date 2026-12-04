// The admin class kit: literal class recipes for the controls and surfaces of
// the admin dashboard that are not components of their own (chips, alerts,
// status dots, inputs, cards, the compact buttons of a toolbar).
// `components/mcpLibrary/ui.ts` re-exports this file.
//
// Every recipe is the member kit (src/ui/) drawn as a class string, on the
// `--ui-*` tokens: buttons are ui/Button at its small size, an input is the
// ui/fields FIELD shape, a chip is a soft-tone pill, an alert is ui/Banner's
// soft tone without a border, a card has a border and no shadow. Nothing is
// smaller than 12 px. A status colour is a pair: the soft token is the
// background, the plain token (the kit's ink) is the text.
//
// Literal strings only: Tailwind emits what it can find in the source, never a
// class assembled at runtime. The button hovers use `hover:not-disabled:`
// rather than the kit's `enabled:hover:`, because callers put these recipes on
// links too, which have no :enabled state.

import { FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/** What every button recipe shares: ui/Button's small size (28 high, 13 px, the control radius) and the kit focus ring. */
const BTN = `inline-flex min-h-[var(--ui-height-control-sm)] shrink-0 items-center justify-center gap-1.5 rounded-[var(--ui-radius-md)] px-3 py-1 font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${TEXT_SM} ${FOCUS_RING}`;

/** The primary action at toolbar size: ui/Button primary, the dark fill. */
export const PRIMARY_BTN = `${BTN} bg-[var(--ui-primary)] text-[var(--ui-on-primary)] hover:not-disabled:bg-[color-mix(in_srgb,var(--ui-primary)_86%,var(--ui-bg-surface))]`;

/** ui/Button secondary at toolbar size: an outline on the surface. */
export const SECONDARY_BTN = `${BTN} border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] hover:not-disabled:bg-[var(--ui-bg-subtle)]`;

/** ui/Button ghost, a little tighter: text only, a fill under the pointer. */
export const QUIET_BTN = `inline-flex min-h-[var(--ui-height-control-sm)] shrink-0 items-center gap-1.5 rounded-[var(--ui-radius-md)] px-2 py-1 font-medium text-[var(--ui-text-muted)] transition-colors hover:not-disabled:bg-[var(--ui-bg-subtle)] hover:not-disabled:text-[var(--ui-text)] disabled:opacity-50 disabled:cursor-not-allowed ${TEXT_SM} ${FOCUS_RING}`;

/** A destructive action outside a confirmation: a quiet danger outline, not the solid fill ui/Button keeps for the confirmation itself. */
export const DANGER_BTN = `${BTN} border border-[color-mix(in_srgb,var(--ui-danger)_40%,transparent)] bg-[var(--ui-bg-surface)] text-[var(--ui-danger)] hover:not-disabled:bg-[var(--ui-danger-soft)]`;

/**
 * A text field, select or text area: the ui/fields FIELD shape (36 high, 14 px, the strong border on the surface,
 * the kit focus ring). A minimum height and vertical padding instead of FIELD's fixed height, because callers put
 * this on text areas too.
 */
export const INPUT = `w-full min-w-0 min-h-[var(--ui-height-control)] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 py-[7px] text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)] transition-colors duration-[var(--ui-motion-fast)] hover:border-[var(--ui-text-subtle)] disabled:cursor-not-allowed disabled:opacity-50 ${TEXT_MD} ${FOCUS_RING}`;

export const LABEL = `block mb-1 font-medium text-[var(--ui-text)] ${TEXT_SM}`;

export const HINT = `mt-1 text-[var(--ui-text-subtle)] ${TEXT_XS}`;

/** A card: the kit's outline card (16 radius, 1 px border, 16 padding), never a shadow. */
export const CARD = 'flex flex-col gap-3 p-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';

/** A card that is one button: the stronger border under the pointer, the kit focus ring. */
export const CARD_BUTTON = `group flex flex-col gap-3 p-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-left transition-colors hover:border-[var(--ui-border-strong)] ${FOCUS_RING}`;

export const DASHED = 'flex items-start gap-3 px-4 py-3 rounded-[var(--ui-radius-lg)] border border-dashed border-[var(--ui-border-strong)]';

/** A quiet group label above a block: sentence case, never uppercase or tracked. */
export const EYEBROW = `m-0 font-medium text-[var(--ui-text-subtle)] ${TEXT_XS}`;

export const SECTION_TITLE = `m-0 flex items-baseline gap-2 font-semibold text-[var(--ui-text)] ${TEXT_MD}`;

export const CHIP = `inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--ui-border)] text-[var(--ui-text-muted)] whitespace-nowrap ${TEXT_XS}`;

export const CHIP_SUCCESS = `inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-[var(--ui-success-soft)] text-[var(--ui-success)] ${TEXT_XS}`;

export const CHIP_WARNING = `inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-[var(--ui-warning-soft)] text-[var(--ui-warning)] ${TEXT_XS}`;

export const CHIP_ERROR = `inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-[var(--ui-danger-soft)] text-[var(--ui-danger)] ${TEXT_XS}`;

export const CHIP_INFO = `inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-[var(--ui-info-soft)] text-[var(--ui-info)] ${TEXT_XS}`;

/** Alerts in ui/Banner's dialect: the soft tone, no border, the control radius, 13 px in the ink. */
export const ALERT_ERROR = `flex items-start gap-2 rounded-[var(--ui-radius-md)] px-3 py-2 bg-[var(--ui-danger-soft)] text-[var(--ui-danger)] ${TEXT_SM}`;

export const ALERT_WARNING = `flex items-start gap-2 rounded-[var(--ui-radius-md)] px-3 py-2 bg-[var(--ui-warning-soft)] text-[var(--ui-warning)] ${TEXT_SM}`;

export const ALERT_INFO = `flex items-start gap-2 rounded-[var(--ui-radius-md)] px-3 py-2 bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)] ${TEXT_SM}`;

export const ALERT_SUCCESS = `flex items-start gap-2 rounded-[var(--ui-radius-md)] px-3 py-2 bg-[var(--ui-success-soft)] text-[var(--ui-success)] ${TEXT_SM}`;

/** A filter chip as ui/FilterChip draws it: selected is a fill and the ink, nothing else. */
export const FILTER_CHIP_ON = `inline-flex items-center gap-1 px-3 py-1 rounded-full transition-colors bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)] ${TEXT_SM} ${FOCUS_RING}`;

export const FILTER_CHIP_OFF = `inline-flex items-center gap-1 px-3 py-1 rounded-full transition-colors text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)] ${TEXT_SM} ${FOCUS_RING}`;

/** Status dots, the size and colours of ui/StatusPill's dot. */
export const DOT_LIVE = 'size-2 rounded-full bg-[var(--ui-success)] shrink-0';
export const DOT_OFF = 'size-2 rounded-full bg-[var(--ui-text-subtle)] shrink-0';
export const DOT_WARN = 'size-2 rounded-full bg-[var(--ui-warning)] shrink-0';
export const DOT_ERROR = 'size-2 rounded-full bg-[var(--ui-danger)] shrink-0';

/**
 * A themed range input (shared/Slider uses it): an off-track bar with an ink
 * thumb on a page-coloured ring, the same parts as the switch. Put it on any
 * `<input type="range">` instead of the browser's own accent-coloured slider.
 */
export const RANGE_INPUT = 'h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--control-track-off)] disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-primary)] [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-[var(--control-knob)] [&::-webkit-slider-thumb]:bg-[var(--text-primary)] [&::-webkit-slider-thumb]:shadow-sm [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-[var(--control-knob)] [&::-moz-range-thumb]:bg-[var(--text-primary)] [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[var(--control-track-off)]';
