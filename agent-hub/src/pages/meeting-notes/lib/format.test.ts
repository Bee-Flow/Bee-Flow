import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatMeetingLength, formatRelativeDate, formatSpeakerLabel } from './format';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * formatRelativeDate takes `now - d` in seconds. Pinned so the Date arithmetic
 * can be written with getTime(): both operands are Date objects there, valueOf
 * and getTime are the same number, and an invalid input never reaches the
 * subtraction (it returns '' first).
 */

const NOW = new Date('2026-09-14T09:12:00Z');

describe('formatRelativeDate', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
    });
    afterEach(() => vi.useRealTimers());

    const ago = (s: number) => new Date(NOW.getTime() - s * 1000);

    it('is empty for nothing and for an unreadable date', () => {
        expect(formatRelativeDate(undefined)).toBe('');
        expect(formatRelativeDate(null)).toBe('');
        expect(formatRelativeDate('')).toBe('');
        expect(formatRelativeDate('not a date')).toBe('');
        expect(formatRelativeDate(NaN)).toBe('');
    });

    it('walks the ladder in English', () => {
        expect(formatRelativeDate(ago(0))).toBe('now');
        expect(formatRelativeDate(ago(59))).toBe('now');
        expect(formatRelativeDate(ago(60))).toBe('1 min ago');
        expect(formatRelativeDate(ago(3599))).toBe('59 min ago');
        expect(formatRelativeDate(ago(3600))).toBe('1 hr ago');
        expect(formatRelativeDate(ago(86400))).toBe('yesterday');
        expect(formatRelativeDate(ago(604799))).toBe('6 days ago');
    });

    it('speaks Dutch on a Dutch screen', () => {
        expect(formatRelativeDate(ago(10), 'nl')).toBe('nu');
        expect(formatRelativeDate(ago(180), 'nl')).toBe('3 min. geleden');
        expect(formatRelativeDate(ago(86400), 'nl')).toBe('gisteren');
    });

    it('a future date is "now"', () => {
        expect(formatRelativeDate(new Date(NOW.getTime() + 86400 * 1000))).toBe('now');
    });

    it('accepts a Date, an ISO string and an epoch number', () => {
        const then = ago(7200);
        expect(formatRelativeDate(then)).toBe('2 hr ago');
        expect(formatRelativeDate(then.toISOString())).toBe('2 hr ago');
        expect(formatRelativeDate(then.getTime())).toBe('2 hr ago');
    });

    it('older than a week: the short date, with the year only when it is not this year', () => {
        const sameYear = new Date('2026-03-02T10:00:00Z');
        const otherYear = new Date('2025-03-02T10:00:00Z');
        expect(formatRelativeDate(sameYear)).toBe(sameYear.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' }));
        expect(formatRelativeDate(otherYear)).toBe(otherYear.toLocaleDateString('en-GB', { month: 'short', day: 'numeric', year: 'numeric' }));
    });
});

describe('formatSpeakerLabel', () => {
    const t = (_key: string | undefined, fallback?: unknown, params?: Record<string, unknown> | null) =>
        String(_key === 'meeting_notes.speaker_n' ? 'Spreker {n}' : fallback).replace('{n}', String(params?.n ?? ''));

    it('names a numbered speaker in the language of the screen', () => {
        expect(formatSpeakerLabel('SPEAKER_01', t)).toBe('Spreker 01');
        expect(formatSpeakerLabel('SPEAKER_01')).toBe('Speaker 01');
        expect(formatSpeakerLabel('anna')).toBe('Anna');
    });
});

describe('formatMeetingLength', () => {
    const t = ((_key: string, fallback: string, vars?: Record<string, unknown>) => fallback.replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k]))) as TranslateFn;

    it('reads as words, not as a clock', () => {
        expect(formatMeetingLength(2340, t)).toBe('39 min');
        expect(formatMeetingLength(3900, t)).toBe('1 h 5 min');
        expect(formatMeetingLength(7200, t)).toBe('2 h');
        expect(formatMeetingLength(20, t)).toBe('1 min');
    });

    it('is empty without a length', () => {
        expect(formatMeetingLength(0, t)).toBe('');
        expect(formatMeetingLength(undefined, t)).toBe('');
        expect(formatMeetingLength(Infinity, t)).toBe('');
    });
});
