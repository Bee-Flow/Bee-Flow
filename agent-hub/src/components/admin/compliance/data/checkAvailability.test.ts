import { describe, expect, it } from 'vitest';
import { checkPauseReason, licensedSection, type CheckPolicy } from './checkAvailability';

const paused: CheckPolicy = {
    failed: false,
    controls: {
        organizationId: 'home', canManage: true, revision: 'r1', enabled: false, scopeChangedAt: null,
        frameworks: [
            { id: 'data_act', regulation: 'DATA_ACT', active: false, enabled: true, locked: null },
            { id: 'custom', regulation: 'CUSTOM', active: false, enabled: false, locked: 'not_granted' },
        ],
    },
};

describe('section licence while Compliance checks are paused', () => {
    it('keeps the licensed Data Act register accessible and hides check runs', () => {
        expect(licensedSection(paused, 'portability')).toBe(true);
        expect(checkPauseReason(paused, (_key, fallback) => fallback, 'DATA_ACT')).toBe('Checks paused');
    });

    it('refuses deep links to unlicensed registers and framework pages', () => {
        expect(licensedSection(paused, 'soa')).toBe(false);
        expect(licensedSection(paused, 'machinery')).toBe(false);
        expect(licensedSection(paused, 'custom')).toBe(false);
        expect(checkPauseReason(paused, (_key, fallback) => fallback, 'CUSTOM')).toBe('Framework unavailable');
        expect(licensedSection(paused, 'settings')).toBe(true);
    });
});
