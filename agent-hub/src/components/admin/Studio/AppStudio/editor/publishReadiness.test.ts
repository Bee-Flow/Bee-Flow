import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { GoLiveLine, GoLiveView } from '../tests/goLiveApi';
import { publishReadiness } from './publishReadiness';
import type { ReadinessInput } from './publishReadiness';
import { GROUPS, ORG, PRIVATE } from './publishAccessSummary';

// The fallback, with its values filled in: what an English reader sees.
const t = ((_key: string, fallback?: unknown, values?: Record<string, unknown>) => String(fallback ?? '')
    .replace(/\{(\w+)\}/g, (_m, k: string) => String(values?.[k] ?? ''))) as TranslateFn;

const line = (key: string, need: GoLiveLine['need']): GoLiveLine => ({ key, code: 'x', need, text: key });
const view = (lines: GoLiveLine[], over: Partial<GoLiveView> = {}): GoLiveView => ({
    outcome: 'needs_ack', sentence: '', exempt: false, fingerprint: 'fp', lines, missingAcks: lines.filter((l) => l.need === 'ack').map((l) => l.key),
    missingReasons: [], impact: { changes: [], typeChanges: [] }, round: null, tests: [],
    policy: { policy: 'warn', source: 'default', defaultPolicy: 'warn', orgMinimum: null, appPolicy: null },
    ...over,
});
const input = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
    audience: ORG, currentAudience: PRIVATE, groupsIncomplete: false, managed: false,
    view: null, loading: false, acks: new Set(), reasons: {}, ...over,
});

describe('publishReadiness', () => {
    it('keeps Publish off while a line of the check is not acknowledged, and says how many', () => {
        const r = publishReadiness(input({ view: view([line('a', 'ack'), line('b', 'ack'), line('c', 'info')]) }), t);
        expect(r).toMatchObject({ ready: false, reason: 'Acknowledge the lines of the check first. Still open: 2.' });
        expect(publishReadiness(input({ view: view([line('a', 'ack')]), acks: new Set(['a']) }), t).ready).toBe(true);
    });

    it('a warning of a failed test is a line to acknowledge too: no one click past it', () => {
        const failed = view([line('test_failed:t1', 'ack')], { round: { verdict: 'failed', reportId: 'r', jobId: null, tests: [] } });
        expect(publishReadiness(input({ view: failed }), t).ready).toBe(false);
    });

    it('asks a fix first, and a reason for every part that is gone', () => {
        expect(publishReadiness(input({ view: view([line('a', 'fix')]) }), t).reason).toBe('Fix what the check names first.');
        const gone = view([line('removed:field:x', 'reason')]);
        expect(publishReadiness(input({ view: gone }), t).reason).toBe('Say why each part that is gone was removed.');
        expect(publishReadiness(input({ view: gone, reasons: { 'removed:field:x': 'not used' } }), t).ready).toBe(true);
    });

    it('under block, the lines wait for a second person and the dialog can ask one', () => {
        const blocked = view([line('a', 'ack')], { policy: { policy: 'block', source: 'app', defaultPolicy: 'warn', orgMinimum: null, appPolicy: 'block' } });
        const r = publishReadiness(input({ view: blocked, acks: new Set(['a']) }), t);
        expect(r).toMatchObject({ ready: false, needsSecond: true });
        expect(r.reason).toMatch(/A second person acknowledges the lines of the check first \(still open: 1\)/);
    });

    it('a check that still runs does not stop Publish: publishing waits for it', () => {
        expect(publishReadiness(input({ view: view([line('w', 'wait')]) }), t)).toMatchObject({ ready: true, reason: null });
    });

    it('waits for the check to be read, but not for one that could not be read', () => {
        expect(publishReadiness(input({ loading: true }), t)).toMatchObject({ ready: false, reason: 'The check is still being read.' });
        expect(publishReadiness(input(), t).ready).toBe(true);
    });

    it('a draft the server refused stays refused: Publish is off and says where the list is; making the app private still works', () => {
        expect(publishReadiness(input({ refusedErrors: 2 }), t)).toMatchObject({ ready: false, reason: 'Publishing was refused for what is listed at the top (2): fix it in the app first.' });
        expect(publishReadiness(input({ refusedErrors: 2, audience: PRIVATE, currentAudience: ORG }), t).ready).toBe(true);
        expect(publishReadiness(input({ refusedErrors: 0 }), t).ready).toBe(true);
    });

    it('the audience: no groups ticked, or private already', () => {
        expect(publishReadiness(input({ audience: GROUPS, groupsIncomplete: true }), t).reason).toBe('Choose at least one group.');
        expect(publishReadiness(input({ audience: PRIVATE, currentAudience: PRIVATE }), t).reason).toBe('The app is a private draft already.');
        expect(publishReadiness(input({ audience: PRIVATE, currentAudience: ORG, view: view([line('a', 'ack')]) }), t).ready).toBe(true);
        expect(publishReadiness(input({ managed: true, view: view([line('a', 'ack')]) }), t).ready).toBe(true);
    });
});
