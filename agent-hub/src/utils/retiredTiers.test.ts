import { describe, expect, it } from 'vitest';
import { readRetiredTier } from './retiredTiers';

describe('readRetiredTier', () => {
    it('reads the retired Flow tier as Think and leaves every other key alone', () => {
        expect(readRetiredTier('standard')).toBe('thinking');
        expect(readRetiredTier('fast')).toBe('fast');
        expect(readRetiredTier('custom:legal')).toBe('custom:legal');
        expect(readRetiredTier(null)).toBeNull();
        expect(readRetiredTier('toString')).toBe('toString');
    });
});
