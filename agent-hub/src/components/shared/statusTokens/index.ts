import {
    AlertTriangle,
    CheckCircle2,
    ClipboardList,
    Clock,
    Info,
    Loader2,
    MinusCircle,
    Pause,
    Pencil,
    Pin,
    Power,
    ShieldCheck,
    ShieldQuestion,
    XCircle,
} from 'lucide-react';
import { STATUS_KEYS, type StatusKey, type StatusToken, type SkipGroup, type RunStepLike } from './statusTokens.types';
import { ALIASES } from './statusTokens.constants';
import { STATUS_METADATA } from './statusTokens.metadata';
import { own, skipGroupOfStep } from './statusTokens.helpers';
export { skipGroupOfStep } from './statusTokens.helpers';
export { SKIP_REASONS } from './statusTokens.metadata';
export { STATUS_KEYS, type StatusKey, type StatusToken, type SkipGroup, type RunStepLike } from './statusTokens.types';

// The phone can check the same status definitions without loading the
// web icon renderer. Resolve the names here, once, for the Studio UI.
const icons = {
    AlertTriangle,
    CheckCircle2,
    ClipboardList,
    Clock,
    Info,
    Loader2,
    MinusCircle,
    Pause,
    Pencil,
    Pin,
    Power,
    ShieldCheck,
    ShieldQuestion,
    XCircle,
};

export const STATUS_TOKENS = Object.fromEntries(STATUS_KEYS.map(key => {
    const row = STATUS_METADATA[key];
    return [key, { ...row, icon: icons[row.icon] }];
})) as Record<StatusKey, StatusToken>;

/** The canonical key for a raw status string, or null when there is none. */
function canonicalKey(status: string | null | undefined): StatusKey | null {
    if (!status) return null;
    const lower = String(status).toLowerCase();
    const alias = own(ALIASES, lower);
    if (alias) return alias;
    if ((STATUS_KEYS as readonly string[]).includes(lower)) return lower as StatusKey;
    return null;
}

/**
 * Look up a token by status string. Falls back to `idle` for anything
 * outside the canonical set so call sites can safely pass through
 * unknown server-side statuses without crashing — they'll just render
 * as the neutral idle token.
 *
 * A recorded STEP row should go through `tokenForStep` instead: a bare
 * `'skipped'` carries no reason, and this function will not guess one.
 */
export function tokenFor(status: string | null | undefined): StatusToken {
    const key = canonicalKey(status);
    return key ? STATUS_TOKENS[key] : STATUS_TOKENS.idle;
}

/**
 * The token's word, translated. Pure — `t` arrives as an argument so this
 * module stays React-free and the i18n guard still sees the keys (they are
 * `labelKey:` carriers in statusTokens.metadata). Same shape as
 * `StatusActionPill.statusWord`.
 */
export function statusLabel(
    t: (key: string, fallback: string) => string,
    token: StatusToken,
): string {
    return t(token.labelKey, token.labelEn);
}

// ── Skips: which grey, which amber ──────────────────────────────────

/** The token a skip group wears. Unknown → the neutral `skipped` token. */
export function tokenForSkip(group: SkipGroup | null | undefined): StatusToken {
    if (group === 'no_work') return STATUS_TOKENS.nothing_to_do;
    if (group === 'pinned') return STATUS_TOKENS.pinned;
    return STATUS_TOKENS.skipped;
}

/**
 * The token for a recorded run-step row — `tokenFor` plus the skip nuance.
 *
 * Every surface that renders a STEP should use this; `tokenFor` is for a RUN
 * status and for the odd caller that only has a word.
 */
export function tokenForStep(step: RunStepLike | null | undefined): StatusToken {
    if (canonicalKey(step?.status) !== 'skipped') return tokenFor(step?.status);
    return tokenForSkip(skipGroupOfStep(step));
}
