/**
 * The notices of the crypto transition window (cryptoTransition.mts): which are due at a moment,
 * and their text. Fixed sentences, dates and totals only. No state and no store in here.
 */

import { LEGACY_KINDS } from './cryptoTransitionCounters.mts';
import type { CounterSnapshot, LegacyKind } from './cryptoTransitionCounters.mts';

export type NoticeKind = 'crypto_transition_started' | 'crypto_transition_ending' | 'crypto_transition_ended';

/** The window a notice is about: its start, its end (null: never) and its length in days. */
export interface TransitionWindow { startedAtMs: number; endsAtMs: number | null; days: number }

const DAY_MS = 86_400_000;
export const ENDING_NOTICE_DAYS = 14;

const KIND_WORDS: Record<LegacyKind, string> = {
    unsealed_request: 'requests without the transport seal',
    legacy_password_login: 'sign-ins on the older password exchange',
    missing_pqs: 'licences or modules without the additional signature',
    legacy_envelope_read: 'values read in an older storage format',
    fallback_key_read: 'values read under an older key',
    legacy_search_key: 'lookups under an older index key',
    redis_tls_unverified: 'connections to Redis with an unverified certificate',
    services_key_on_search: 'search requests with the shared services key instead of SEARCH_API_KEY',
};

function totalsSentence(snapshot: CounterSnapshot): string {
    const parts = LEGACY_KINDS.filter((k) => snapshot[k].total > 0).map((k) => `${snapshot[k].total} ${KIND_WORDS[k]}`);
    return parts.length ? `Counted so far: ${parts.join('; ')}.` : 'Nothing on an older form has been counted so far.';
}

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * The text of a notice. `remaining` is a sentence on the rows the conversion jobs still have to go through
 * (./conversionProgress.mts remainingSentence), '' when there is nothing to say.
 */
export function noticeText(kind: NoticeKind, endsAtMs: number | null, snapshot: CounterSnapshot, remaining = ''): { category: string; title: string; message: string } {
    const totals = remaining ? `${totalsSentence(snapshot)} ${remaining}` : totalsSentence(snapshot);
    if (kind === 'crypto_transition_started') {
        return {
            category: 'heads_up',
            title: 'Encryption upgrade started',
            message: (endsAtMs !== null
                ? `This Bee Flow now uses its upgraded encryption. Older apps and stored values keep working until ${day(endsAtMs)}; after that an app that was not updated has to be updated first.`
                : 'This Bee Flow now uses its upgraded encryption. Older apps and stored values keep working; no end date is set.')
                + ` ${totals}`,
        };
    }
    if (kind === 'crypto_transition_ending') {
        return {
            category: 'heads_up',
            title: 'Encryption upgrade: older apps stop working soon',
            message: `From ${endsAtMs !== null ? day(endsAtMs) : 'the end date'} this Bee Flow no longer accepts apps and sign-ins that were not updated. ${totals}`,
        };
    }
    return {
        category: 'heads_up',
        title: 'Encryption upgrade completed',
        message: `This Bee Flow no longer accepts apps and sign-ins that were not updated. ${totals}`,
    };
}

/**
 * The notices that are due at `now`, in the order they are sent. Each has its own period (the
 * first two weeks, the last two weeks, the two weeks after the end), so an organisation made
 * long after a moment passed is not told about it.
 */
export function noticesDueAt(now: number, window: TransitionWindow): NoticeKind[] {
    const period = ENDING_NOTICE_DAYS * DAY_MS;
    const { startedAtMs, endsAtMs: end } = window;
    const due: NoticeKind[] = [];
    if (now < startedAtMs + period && (end === null || now < end)) due.push('crypto_transition_started');
    if (end === null) return due;
    if (now >= end) {
        if (now < end + period) due.push('crypto_transition_ended');
    } else if (window.days > ENDING_NOTICE_DAYS && now >= end - period) {
        due.push('crypto_transition_ending');
    }
    return due;
}
