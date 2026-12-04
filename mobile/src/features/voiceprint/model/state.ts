/** What the Voice profile group shows, from the availability payload. */

import type { VoiceprintAvailability } from './types';

/**
 * Hidden unless the server says the feature can be used. Someone on a
 * deployment without it must never learn a biometric feature exists.
 */
export function voiceprintVisible(state: VoiceprintAvailability | null | undefined): boolean {
    return Boolean(state?.available);
}

/** The error key the server reports for a failed attempt, as a translation key. */
export function errorKey(code: string | null | undefined): string {
    return `voiceprint.error_${code || 'enroll_failed'}`;
}

/** Progress toward the target length, 0..1. */
export function readingProgress(elapsed: number, target: number): number {
    return target > 0 ? Math.min(elapsed / target, 1) : 0;
}

export function clock(seconds: number): string {
    const s = Math.max(0, Math.floor(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
