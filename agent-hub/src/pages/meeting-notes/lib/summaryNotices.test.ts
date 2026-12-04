// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { noticeText, splitSummaryNotices, withoutRepeatedTitle } from './summaryNotices';

const t = (_k: string | undefined, fallback?: unknown, params?: Record<string, unknown> | null) =>
    String(fallback).replace(/\{(\w+)\}/g, (_m, k: string) => String(params?.[k] ?? ''));

describe('summary notices', () => {
    it('takes a Dutch pipeline warning out of the summary and says it in the reader\'s language, with the real button name', () => {
        const stored = "⚠️ Het bepalen van actiepunten, besluiten en vragen is niet gelukt voor deze opname; wat er al stond is bewaard. Probeer 'Opnieuw'.\n\n## Samenvatting\nWe spraken af.";
        const { notices, body } = splitSummaryNotices(stored);
        expect(body).toBe('## Samenvatting\nWe spraken af.');
        expect(notices).toHaveLength(1);
        expect(notices[0].code).toBe('artifacts_failed');
        expect(noticeText(t, notices[0])).toBe('The action items, decisions and questions could not be worked out for this recording; what was there is kept. Use "Regenerate" to try again.');
    });

    it('keeps the numbers a notice carries, and an unknown line as it was', () => {
        const { notices } = splitSummaryNotices('⚠️ Transcription stopped early at 12:34 — the rest is missing.\nℹ️ Something new\nBody');
        expect(noticeText(t, notices[0])).toMatch(/at 12:34;/);
        expect(notices[1]).toMatchObject({ code: null, tone: 'info', text: 'Something new' });
    });

    it('a summary without notices is left alone', () => {
        expect(splitSummaryNotices('Just a summary')).toEqual({ notices: [], body: 'Just a summary' });
    });
});

describe('withoutRepeatedTitle', () => {
    it('drops a first line that only repeats the section title', () => {
        expect(withoutRepeatedTitle('## Samenvatting\nDe klant wil het.')).toBe('De klant wil het.');
        expect(withoutRepeatedTitle('# **Summary**\n\nText')).toBe('Text');
    });
    it('keeps any other first line', () => {
        expect(withoutRepeatedTitle('## Besluiten\nEen')).toBe('## Besluiten\nEen');
        expect(withoutRepeatedTitle('De klant wil het.')).toBe('De klant wil het.');
    });
});
