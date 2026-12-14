import { describe, expect, it } from 'vitest';
import type { SpeedDecision } from '@/api/studioWarehouseSpeed';
import { countText, decisionText, secondsText } from './speedWords';

const t = (key: string, fallback: string, values: Record<string, string | number> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(values[k] ?? ''));

describe('speedWords', () => {
    it('writes seconds with the reader\'s decimal separator', () => {
        expect(secondsText(1000, t, 'nl')).toBe('1,0 s');
        expect(secondsText(2200, t, 'nl')).toBe('2,2 s');
        expect(secondsText(50, t, 'nl')).toBe('0,05 s');
        expect(secondsText(1000, t, 'en')).toBe('1.0 s');
        expect(secondsText(15000, t, 'nl')).toBe('15 s');
    });

    it('chooses the singular for a count of one', () => {
        const en = { one: '1 automatic index', other: '{n} automatic indexes' };
        expect(countText(t, 'k', en, 1)).toBe('1 automatic index');
        expect(countText(t, 'k', en, 3)).toBe('3 automatic indexes');
        const d = { shape: 's', decision: 'proposed', reason: 'over_limit', index: null, detail: { limit: 1 } } as unknown as SpeedDecision;
        expect(decisionText(d, t)).toBe('Proposed: . This table has its 1 automatic index already.');
    });
});
