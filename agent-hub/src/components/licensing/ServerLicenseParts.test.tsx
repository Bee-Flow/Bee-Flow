import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TranslationContext } from '@/hooks/useTranslation';
import { dictionaryTranslation } from '@/test/i18n';

/**
 * The facts of a server-wide licence in a Dutch session: the billing period is a Dutch word, not the
 * API's "yearly", and the expiry date is written in Dutch, not fixed British English.
 */
const DUTCH: Record<string, string> = {
    'admin_server_licence.billing_yearly': 'Jaarlijks',
    'admin_server_licence.expires_in_days': '{date} · nog {n} dagen',
};
const DUTCH_DAYS: Record<string, string> = {
    ...DUTCH,
    'admin_server_licence.expires_in_one_day': '{date} · nog 1 dag',
    'admin_server_licence.expires_today': '{date} · verloopt vandaag',
};
import { ServerLicenseFacts, billingPeriodLabel, expiryText } from './ServerLicenseParts';

describe('ServerLicenseFacts in Dutch', () => {
    it('translates the billing period and writes the expiry date in Dutch', () => {
        render(
            <TranslationContext.Provider value={dictionaryTranslation(DUTCH, 'nl')}>
                <ServerLicenseFacts licence={{ issuer: 'x', billingInterval: 'yearly', expiresAt: '2020-12-27T00:00:00Z' }} />
            </TranslationContext.Provider>,
        );
        expect(screen.getByText('Jaarlijks')).toBeInTheDocument();
        expect(screen.queryByText('yearly')).toBeNull();
        expect(screen.getByText('27 dec 2020')).toBeInTheDocument();
        expect(screen.queryByText(/Dec 2020/)).toBeNull();
    });

    it('writes one day left in the singular and the last day as today', () => {
        const { t } = dictionaryTranslation(DUTCH_DAYS, 'nl');
        expect(expiryText(t, '27 dec', 1)).toBe('27 dec · nog 1 dag');
        expect(expiryText(t, '27 dec', 0)).toBe('27 dec · verloopt vandaag');
        expect(expiryText(t, '27 dec', 5)).toBe('27 dec · nog 5 dagen');
        expect(expiryText(t, '27 dec', -2)).toBe('27 dec');
        const en = (_key: string, fallback?: unknown, vars?: Record<string, unknown>) =>
            String(fallback).replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k]));
        expect(expiryText(en, '27 Dec', 1)).toBe('27 Dec · 1 day left');
    });

    it('never shows a period it does not know as the API wrote it', () => {
        const t = (_key: string, fallback?: unknown) => String(fallback);
        expect(billingPeriodLabel(t, 'monthly')).toBe('Monthly');
        expect(billingPeriodLabel(t, 'per_fortnight_v2')).toBe('—');
        expect(billingPeriodLabel(t, undefined)).toBe('—');
    });
});
