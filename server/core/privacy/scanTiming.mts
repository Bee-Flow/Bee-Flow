/**
 * Write down how long one Privacy Shield check took (stores/privacyTimingStore.mts), for the administrators' answer
 * to "is it the privacy check or the AI?". Fire and forget: a failed write never touches the chat turn, and a check
 * without an organisation is not written (the figures are per organisation).
 */

import { createRequire } from 'node:module';
import type { PrivacyCheckKind, PrivacyTimingStore } from '../../stores/privacyTimingStore.mts';

const nodeRequire = createRequire(import.meta.url);

type BestEffort = (where: string, err: unknown) => void;

let storeFor: () => Pick<PrivacyTimingStore, 'record'> = () =>
    (nodeRequire('../../stores/privacyTimingStore.mts') as typeof import('../../stores/privacyTimingStore.mts')).privacyTimings();

export function recordPrivacyCheck(orgId: string | null | undefined, kind: PrivacyCheckKind, ms: number): void {
    if (!orgId || !Number.isFinite(ms)) return;
    try {
        storeFor().record(orgId, kind, ms).catch((err: unknown) => {
            (nodeRequire('../../utils/bestEffort.js') as { bestEffort: BestEffort }).bestEffort('core/privacy/scanTiming:record', err);
        });
    } catch (err) {
        (nodeRequire('../../utils/bestEffort.js') as { bestEffort: BestEffort }).bestEffort('core/privacy/scanTiming:record', err);
    }
}

/** Test seam: the store the rows go to. */
export function _setTimingStore(fn: () => Pick<PrivacyTimingStore, 'record'>): void {
    storeFor = fn;
}
