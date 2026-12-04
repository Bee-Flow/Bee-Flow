import { clock, errorKey, readingProgress, voiceprintVisible } from './state';
import type { VoiceprintAvailability } from './types';

const base: VoiceprintAvailability = {
    available: true,
    enrolled: false,
    voiceprint: null,
    coverage: { enrolled: 0, members: 0 },
    limits: { minSeconds: 12, targetSeconds: 25, maxSeconds: 28 },
};

describe('voice profile state', () => {
    it('shows only when the server says it is available', () => {
        expect(voiceprintVisible(base)).toBe(true);
        expect(voiceprintVisible({ ...base, available: false })).toBe(false);
        expect(voiceprintVisible(null)).toBe(false);
        expect(voiceprintVisible(undefined)).toBe(false);
    });

    it('names the error key, defaulting to a failed enrolment', () => {
        expect(errorKey('too_short')).toBe('voiceprint.error_too_short');
        expect(errorKey(null)).toBe('voiceprint.error_enroll_failed');
    });

    it('clamps progress and formats the clock', () => {
        expect(readingProgress(50, 25)).toBe(1);
        expect(readingProgress(5, 25)).toBeCloseTo(0.2);
        expect(readingProgress(5, 0)).toBe(0);
        expect(clock(65)).toBe('1:05');
        expect(clock(-3)).toBe('0:00');
    });
});
