/** The few class strings the Cowork assignment pages share, on the redesign's tokens (ui/tokens.css). */
import { FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

export const FIELD = `w-full min-w-0 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 py-2 text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)] ${TEXT_MD} ${FOCUS_RING}`;
export const SECTION_HEAD = 'm-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]';
export const MUTED = `m-0 text-[var(--ui-text-muted)] ${TEXT_SM}`;
export const SMALL = `text-[var(--ui-text-subtle)] ${TEXT_XS}`;
export const PANEL = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';
export const LINK = `rounded text-[var(--ui-text)] underline underline-offset-2 hover:no-underline ${TEXT_SM} ${FOCUS_RING}`;
