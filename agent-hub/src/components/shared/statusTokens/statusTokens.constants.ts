import { type StatusKey } from './statusTokens.types';

/** The neutral recipe — four states share it; see `paused` for why. */
export const NEUTRAL_SOLID = 'text-[var(--text-tertiary)]';

export const NEUTRAL_SUBTLE = 'bg-[var(--bg-secondary)]';

export const NEUTRAL_BADGE = 'bg-[var(--bg-secondary)] text-[var(--text-secondary)]';

/** Server-side spellings that mean a canonical key. */
export const ALIASES: Record<string, StatusKey> = {
    failed: 'error',
    awaiting_confirm: 'awaiting_approval',
    paused_breakpoint: 'paused',
};

export { SKIP_REASONS } from './statusTokens.helpers';
