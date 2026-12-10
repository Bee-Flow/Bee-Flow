import { incognitoAllowsTier, incognitoTiers, newIncognitoSession } from './incognito';

jest.mock('expo-crypto', () => {
    let n = 0;
    return { randomUUID: () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}` };
});

describe('incognito chat', () => {
    it('offers every tier but Investigate', () => {
        const tiers = { auto: { auto: true }, fast: {}, swarm: {}, 'custom:7': {} };
        expect(Object.keys(incognitoTiers(tiers))).toEqual(['auto', 'fast', 'custom:7']);
        expect(incognitoAllowsTier('swarm')).toBe(false);
        expect(incognitoAllowsTier('fast')).toBe(true);
        expect(incognitoAllowsTier(null)).toBe(true);
    });

    it('mints a fresh session id each time', () => {
        const a = newIncognitoSession();
        const b = newIncognitoSession();
        expect(a.sessionId).not.toBe(b.sessionId);
    });
});
