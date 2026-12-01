// What Bee says after something was done (./actionWords.ts): only what holds.
import { describe, expect, it } from 'vitest';
import type { PlanState } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { approvedWords, runReaches, switchedWords } from './actionWords';

const t = ((_key: string, fallback?: string, vars?: Record<string, unknown>) => (fallback ?? '').replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? ''))) as TranslateFn;
const later = '2099-11-30T08:00:00.000Z';
const weekly = { isActive: true, repeatInterval: 'weekly', nextRunAt: later };

describe('approvedWords', () => {
    it('says that it runs by itself only of one that does', () => {
        expect(approvedWords('on', weekly, t, 'en')).toMatch(/^Approved\. It runs by itself from now on\. Next run: .+\d\d:\d\d\.$/);
        expect(approvedWords('on', { ...weekly, repeatInterval: null }, t, 'en')).toMatch(/^Approved\. It runs once: /);
        expect(approvedWords('on', { isActive: true, triggerKind: 'app_event' }, t, 'en')).toBe('Approved. It starts by itself from now on.');
        expect(approvedWords('on', { isActive: true }, t, 'en')).toBe('Approved. Run it whenever you like.');
        expect(approvedWords('on', { isActive: true, nextRunAt: '2020-01-01T08:00:00.000Z' }, t, 'en')).toBe('Approved. It starts right away, and its result appears here.');
    });

    it('says what is still in the way', () => {
        expect(approvedWords('paused', weekly, t, 'en')).toBe('Approved. It is still paused: resume it when it may run.');
        expect(approvedWords('choose_time', weekly, t, 'en')).toBe('Approved. Choose when it runs; until then it waits.');
    });
});

it('resuming names the next run', () => {
    expect(switchedWords(true, { ...weekly, isActive: false }, t, 'en')).toMatch(/^It is on again\. Next run: /);
    expect(switchedWords(false, weekly, t, 'en')).toBe('Paused. Nothing runs until you resume it.');
});

describe('runReaches: what is asked about before it runs', () => {
    const plan = (over: object) => ({ approved: { permissions: { grants: [], sends: 'owner', ...over } } }) as unknown as PlanState;
    it('what changes something or sends to somebody else, not what only tells its owner', () => {
        expect(runReaches({ enabledApps: null }, plan({}))).toBe(false);
        expect(runReaches({ enabledApps: null }, plan({ sends: 'others' }))).toBe(true);
        expect(runReaches({ enabledApps: null }, plan({ grants: [{ app: 'outlook', effect: 'writes', tools: [] }] }))).toBe(true);
    });

    it('without steps nobody knows before it runs, unless it may use no app', () => {
        expect(runReaches({ enabledApps: ['outlook'] }, undefined)).toBe(true);
        expect(runReaches({ enabledApps: [] }, undefined)).toBe(false);
    });
});
