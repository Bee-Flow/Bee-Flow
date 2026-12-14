// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
    NO_FOLDER, countFolders, countStates, countTriggers, filterRows, groupRows, sortRows,
    flowSummaryOf, stepCountOf, stripModelOf, triggerKindOf, triggerTextOf,
} from './overviewModel';

const row = (over = {}) => ({
    id: over.id || Math.random().toString(36).slice(2),
    title: 'Untitled',
    isActive: true,
    isDraft: false,
    triggerType: 'manual',
    lastStatus: null,
    updatedAt: '2026-09-01T00:00:00Z',
    ...over,
});

const LIB = [
    row({ id: 'a', title: 'Zeta', triggerType: 'schedule', scheduleCron: '0 9 * * *', scheduleTz: 'Europe/Amsterdam', lastStatus: 'success', lastRunAt: '2026-09-10T09:00:00Z', nextRunAt: '2026-09-20T09:00:00Z', updatedAt: '2026-09-01T00:00:00Z' }),
    row({ id: 'b', title: 'alpha', triggerType: 'manual', lastStatus: 'failed', lastRunAt: '2026-09-12T09:00:00Z', updatedAt: '2026-09-05T00:00:00Z' }),
    row({ id: 'c', title: 'Mid', isActive: false, triggerType: 'webhook', lastStatus: 'error', updatedAt: '2026-09-03T00:00:00Z' }),
    row({ id: 'd', title: 'Draft one', isDraft: true, isActive: false, triggerType: 'schedule', scheduleCron: '0 9 * * 1', nextRunAt: '2026-09-19T09:00:00Z', updatedAt: null, createdAt: '2026-09-18T00:00:00Z' }),
    row({ id: 'e', title: 'Mailer', triggerType: 'app_event', definition: { trigger: { kind: 'app_event', appEvent: { provider: 'gmail', event: 'mail.new' } }, steps: [{}, {}] }, lastStatus: 'running', folderId: 'f1' }),
];

describe('overviewModel — reading a row', () => {
    it('reads the trigger kind from the column, then the definition, and folds unknowns into "other"', () => {
        expect(triggerKindOf(row({ triggerType: 'schedule' }))).toBe('schedule');
        expect(triggerKindOf(row({ triggerType: null, definition: { trigger: { kind: 'webhook' } } }))).toBe('webhook');
        expect(triggerKindOf(row({ triggerType: 'something_new' }))).toBe('other');
        expect(triggerKindOf(row({ triggerType: null }))).toBe('manual');
    });

    it('uses the real trigger of older gallery drafts, including form and agent filters', () => {
        const form = row({ isActive: false, isDraft: true, definition: { trigger: { kind: 'form' } } });
        const agent = row({ isActive: false, neverLive: true, definition: { trigger: { kind: 'agent_call' } } });
        expect(triggerTextOf(form)).toBe('Form submitted');
        expect(countTriggers([form, agent])).toEqual({ all: 2, form: 1, agent_call: 1 });
        expect(filterRows([form, agent], { trigger: 'agent_call' })).toEqual([agent]);
        expect(groupRows([form], 'trigger').find(l => l.id === 'form')?.rows).toEqual([form]);
    });

    it('shows the configured schedule for a draft but never attributes unpublished edits to the live version', () => {
        const definition = { trigger: { kind: 'schedule', schedule: { cron: '0 9 * * *', tz: 'America/New_York' } } };
        expect(triggerTextOf(row({ isActive: false, isDraft: true, definition }))).toContain('America/New_York');
        const live = row({ liveVersion: 2, pendingChanges: 1, definition });
        expect(triggerTextOf(live)).toBe('Started by hand');
        expect(triggerKindOf(live)).toBe('manual');
        expect(triggerTextOf({ ...live, triggerType: 'app_event', definition: LIB[4].definition })).toBe('App event');
    });

    it('uses the same translated schedule and timezone as the editor', () => {
        const nl = (key, fallback, vars) => {
            if (key === 'automations.schedule.every_day_at') return `Elke dag om ${vars.time}`;
            if (key === 'automations.schedule.with_tz') return `${vars.sentence} · ${vars.tz}`;
            return fallback;
        };
        expect(triggerTextOf(LIB[0], nl)).toBe('Elke dag om 09:00 · Europe/Amsterdam');
    });

    it('describes a schedule in words, an app event by its name, and a manual start as such', () => {
        expect(triggerTextOf(LIB[0])).toMatch(/09:00.*Europe\/Amsterdam/);
        expect(triggerTextOf(LIB[4])).toBe('New email (Gmail)');
        expect(triggerTextOf(LIB[1])).toBe('Started by hand');
        expect(triggerTextOf(LIB[2])).toBe('Webhook');
    });

    it('humanises an app event the catalogue does not know instead of showing the dotted id', () => {
        const a = row({ triggerType: 'app_event', definition: { trigger: { kind: 'app_event', appEvent: { provider: 'meeting-notes', event: 'meeting.processed' } }, steps: [] } });
        expect(triggerTextOf(a)).toBe('Meeting notes: meeting processed');
    });

    it('counts steps only when the definition carries them', () => {
        expect(stepCountOf(LIB[4])).toBe(2);
        expect(stepCountOf(LIB[0])).toBeNull();
    });
});

describe('overviewModel — filtering', () => {
    it('counts every state over the rows given; failed and error are both failing', () => {
        const c = countStates(LIB, new Set());
        expect(c).toMatchObject({ all: 5, live: 3, paused: 1, draft: 1, failing: 2, running: 1 });
    });

    it('a live-run poll makes a row running even when its lastStatus is stale', () => {
        expect(countStates(LIB, new Set(['a'])).running).toBe(2);
        expect(filterRows(LIB, { state: 'running', activeRunIds: new Set(['a']) }).map(r => r.id)).toEqual(['a', 'e']);
    });

    it('filters by state and trigger together', () => {
        expect(filterRows(LIB, { state: 'live', trigger: 'schedule' }).map(r => r.id)).toEqual(['a']);
        expect(filterRows(LIB, { state: 'failing' }).map(r => r.id)).toEqual(['b', 'c']);
        expect(filterRows(LIB, { state: 'draft' }).map(r => r.id)).toEqual(['d']);
    });

    it('counts trigger kinds', () => {
        expect(countTriggers(LIB)).toEqual({ all: 5, schedule: 2, manual: 1, webhook: 1, app_event: 1 });
    });

    it('filters by folder: a folder id, "No folder" for loose rows, all by default', () => {
        const folders = [{ id: 'f1', name: 'Finance' }];
        expect(filterRows(LIB, { folder: 'f1', folders }).map(r => r.id)).toEqual(['e']);
        expect(filterRows(LIB, { folder: NO_FOLDER, folders }).map(r => r.id)).toEqual(['a', 'b', 'c', 'd']);
        expect(filterRows(LIB).map(r => r.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('a folderId that is not a known folder counts as loose, and combines with state', () => {
        const folders = [{ id: 'f1', name: 'Finance' }];
        const rows = LIB.concat(row({ id: 'z', folderId: 'gone' }));
        expect(filterRows(rows, { folder: NO_FOLDER, folders }).map(r => r.id)).toContain('z');
        expect(filterRows(rows, { folder: 'f1', folders, state: 'live' }).map(r => r.id)).toEqual(['e']);
    });

    it('counts folders: every org folder gets an entry, unknown folderIds are loose', () => {
        const folders = [{ id: 'f1', name: 'Finance' }, { id: 'f2', name: 'Empty' }];
        const rows = LIB.concat(row({ id: 'z', folderId: 'gone' }));
        expect(countFolders(rows, folders)).toEqual({ all: 6, [NO_FOLDER]: 5, f1: 1, f2: 0 });
    });
});

describe('overviewModel — sorting', () => {
    it('by name is case-insensitive', () => {
        expect(sortRows(LIB, 'name').map(r => r.title)).toEqual(['alpha', 'Draft one', 'Mailer', 'Mid', 'Zeta']);
    });

    it('recently updated is newest first, falling back to createdAt, ties by name', () => {
        // a and e share a timestamp: Mailer before Zeta.
        expect(sortRows(LIB, 'updated').map(r => r.id)).toEqual(['d', 'b', 'c', 'e', 'a']);
    });

    it('last run is newest first with never-ran rows last; next run is soonest first', () => {
        expect(sortRows(LIB, 'lastRun').map(r => r.id).slice(0, 2)).toEqual(['b', 'a']);
        // never-ran rows: by name — Draft one, Mailer, Mid.
        expect(sortRows(LIB, 'lastRun').map(r => r.id).slice(2)).toEqual(['d', 'e', 'c']);
        expect(sortRows(LIB, 'nextRun').map(r => r.id).slice(0, 2)).toEqual(['d', 'a']);
    });

    it('by status puts failing rows first, then live, draft, paused', () => {
        expect(sortRows(LIB, 'status').map(r => r.id)).toEqual(['b', 'c', 'e', 'a', 'd']);
    });

    it('does not mutate the input', () => {
        const copy = LIB.slice();
        sortRows(LIB, 'name');
        expect(LIB).toEqual(copy);
    });
});

describe('overviewModel — board lanes', () => {
    it('status lanes are always the three, even when empty', () => {
        const lanes = groupRows([LIB[0]], 'status');
        expect(lanes.map(l => [l.id, l.rows.length])).toEqual([['live', 1], ['paused', 0], ['draft', 0]]);
    });

    it('trigger lanes list every kind and add "other" only when something is in it', () => {
        expect(groupRows(LIB, 'trigger').map(l => l.id)).toEqual(['schedule', 'manual', 'webhook', 'app_event']);
        expect(groupRows([row({ triggerType: 'weird' })], 'trigger').map(l => l.id)).toContain('other');
    });

    it('folder lanes are "No folder" plus the org folders, and an unknown folderId stays loose', () => {
        const lanes = groupRows(LIB.concat(row({ id: 'z', folderId: 'gone' })), 'folder', { folders: [{ id: 'f1', name: 'Finance' }] });
        expect(lanes.map(l => [l.label, l.rows.map(r => r.id)])).toEqual([
            ['No folder', ['a', 'b', 'c', 'd', 'z']],
            ['Finance', ['e']],
        ]);
    });
});

const flow = (steps, trigger = { kind: 'manual' }) => row({ definition: { trigger, steps } });
const STEPS = [
    { id: 's1', type: 'ai_step' },
    { id: 's2', type: 'integration_action', label: 'Save to Drive', app: 'google-drive', action: 'drive_upload' },
    { id: 'n', type: 'note' },
    { id: 's3', type: 'loop', icon: 'Mail' },
    { id: 's4', type: 'condition' },
    { id: 's5', type: 'wait' },
    { id: 's6', type: 'set' },
    { id: 's7', type: 'stop_error' },
];

describe('overviewModel — what is in a flow', () => {
    it('lists the trigger, then the first five real steps in order, and counts the rest', () => {
        const m = stripModelOf(flow(STEPS), undefined);
        expect(m.chips.map(c => c.key)).toEqual(['trigger', 's1', 's2', 's3', 's4', 's5']);
        expect(m.more).toBe(2);
        expect(m.empty).toBe(false);
    });

    it('names a chip by its label or its type, and keeps what picks the glyph', () => {
        const m = stripModelOf(flow(STEPS), undefined);
        expect(m.chips[2]).toMatchObject({ label: 'Save to Drive', family: 'app', app: 'google-drive', action: 'drive_upload' });
        expect(m.chips[1].label).not.toBe('');
        expect(m.chips[3].icon).toBe('Mail');
    });

    it('reports a definition without steps as empty and one without a definition as just a trigger', () => {
        expect(stripModelOf(flow([]), undefined).empty).toBe(true);
        const none = stripModelOf(row(), undefined);
        expect(none.empty).toBe(false);
        expect(none.chips).toHaveLength(1);
    });

    it('summarises as trigger → at most three named steps → +N more', () => {
        const a = { ...flow(STEPS, { kind: 'app_event', appEvent: { provider: 'gmail', event: 'mail.new' } }), triggerType: 'app_event' };
        const parts = flowSummaryOf(a).split(' → ');
        expect(parts[0]).toBe('New email (Gmail)');
        expect(parts[2]).toBe('Save to Drive');
        expect(parts).toHaveLength(5);
        expect(parts[4]).toBe('+4 more');
    });

    it('summarises small and absent flows plainly', () => {
        expect(flowSummaryOf(flow([]))).toBe('Started by hand → No steps yet');
        expect(flowSummaryOf(row())).toBe('Started by hand');
    });
});

describe('overview — server fields and filtering', () => {
    it('recognises integrations and tools across old and new step formats', () => {
        const steps = [
            { type: 'integration_action', appId: 'gmail', tool: 'gmail_send' },
            { type: 'integration_action', integrationId: 'google-drive', action: 'drive_list' },
            { type: 'integration_action', app: 'nextcloud', action: 'upload' },
        ];
        expect(stripModelOf(row({ definition: { steps } }), null).chips.slice(1)).toMatchObject([
            { app: 'gmail', action: 'gmail_send' },
            { app: 'google-drive', action: 'drive_list' },
            { app: 'nextcloud', action: 'upload' },
        ]);
    });

    it('keeps unscheduled, invalid and missing dates last on either sort direction', () => {
        const rows = [
            row({ title: 'Blank', lastRunAt: null }),
            row({ title: 'Invalid', lastRunAt: 'bad date' }),
            row({ title: 'Old', lastRunAt: '2025-11-24T00:00:00Z' }),
            row({ title: 'New', lastRunAt: '2026-03-24T00:00:00Z' }),
        ];
        expect(sortRows(rows, 'lastRun', false).map(r => r.title)).toEqual(['New', 'Old', 'Blank', 'Invalid']);
        expect(sortRows(rows, 'lastRun', true).map(r => r.title)).toEqual(['Old', 'New', 'Blank', 'Invalid']);
        expect(rows[0].title).toBe('Blank');
    });

    it('offers the same waiting runs as the count, including both approvals and forms', () => {
        const rows = ['awaiting_approval', 'awaiting_form', 'running', 'error'].map(lastStatus => row({ lastStatus }));
        expect(countStates(rows).waiting).toBe(2);
        expect(filterRows(rows, { state: 'waiting' }).map(r => r.lastStatus)).toEqual(['awaiting_approval', 'awaiting_form']);
    });
});
