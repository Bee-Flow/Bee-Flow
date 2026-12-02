import { describe, expect, it } from 'vitest';
import type { ProviderId } from '@/hooks/useAvailableProviders';
import { calendarsToOffer } from './calendarOffer';

const INFO = { microsoft: true, google: true, orgImport: false, adminName: null };
const providers = (inUse: ProviderId[], offered: ProviderId[] = ['microsoft', 'google', 'nextcloud']) => ({
    uses: (p: ProviderId) => inUse.includes(p),
    offers: (p: ProviderId) => offered.includes(p),
});

describe('which calendar to offer to connect', () => {
    it('offers only Microsoft to someone who works in Microsoft, though the installation has both', () => {
        expect(calendarsToOffer(INFO, providers(['microsoft']))).toMatchObject({ microsoft: true, google: false });
    });

    it('offers only Google to someone who works in Google', () => {
        expect(calendarsToOffer(INFO, providers(['google']))).toMatchObject({ microsoft: false, google: true });
    });

    it('drops a suite the organisation switched off', () => {
        expect(calendarsToOffer(INFO, providers([], ['microsoft']))).toMatchObject({ microsoft: true, google: false });
    });

    it('keeps both while nothing says which suite is theirs, and leaves an unknown answer alone', () => {
        expect(calendarsToOffer(INFO, providers([]))).toMatchObject({ microsoft: true, google: true });
        expect(calendarsToOffer(null, providers(['microsoft']))).toBeNull();
    });
});
