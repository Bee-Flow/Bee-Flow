/**
 * DIFFERENTIAL lockstep: goLive.ts against the web builder's go-live question.
 *
 *   goLiveSentence, putsNewVersionLive, untestedReason, goLiveWords
 *       ↔ header/GoLiveDialog.tsx (cut out of the component file)
 *   agoText, readinessItems
 *       ↔ settings/ReadinessChecklist.tsx (without the automatic AI Act
 *         check, which the phone does not call: `check` stays undefined)
 *
 * and api/readiness.ts against the web's reader of the same answer
 * (api/queries/automation/readiness.ts parseReadiness), on the fields the sheet shows.
 */

import { readReadiness, type Readiness } from '@/features/flow-editor/api/readiness';
import { loadWebFunctions, webSourceText } from '@/shared/testing/webModule';

import { agoText, goLiveSentence, goLiveWords, putsNewVersionLive, readinessItems, testedOnText, untestedReason, type GoLiveKind } from './goLive';
import { liveStateOf, type LiveRow, type LiveState } from './liveState';

type T = (key: string, fallback: string, params?: Record<string, string | number>) => string;

interface WebGoLive {
    goLiveSentence: (live: LiveState, action: GoLiveKind, t: T) => string;
    putsNewVersionLive: (live: LiveState, action: GoLiveKind) => boolean;
    untestedReason: (readiness: Readiness | undefined, failed: boolean, t: T, saved: boolean, version: number | null) => string | null;
    goLiveWords: (live: LiveState, newVersion: boolean, t: T) => { title: string; confirm: string };
}

interface WebChecklist {
    agoText: (iso: string | null, t: T, now?: number) => string;
    readinessItems: (r: Readiness, t: T, check: undefined, version: number | null) => { key: string; state: string; label: string; section?: string }[];
}

const BUILDER = 'components/automation/Builder';
const web = loadWebFunctions<WebGoLive>(`${BUILDER}/header/GoLiveDialog.tsx`, ['goLiveSentence', 'putsNewVersionLive', 'untestedReason', 'goLiveWords']);
const aiActVisible = (r: Readiness | undefined) => !!r && r.aiAct.required && r.aiAct.status !== 'not_required';
const checklist = loadWebFunctions<WebChecklist>(`${BUILDER}/settings/ReadinessChecklist.tsx`, ['agoText', 'aiActState', 'stepsLabel', 'testResult', 'readinessItems'], { aiActVisible });

const t: T = (key, fallback, params) => `${key}|${fallback.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? ''))}`;

const ROWS: LiveRow[] = [
    {},
    { isDraft: true, version: 1 },
    { neverLive: true, version: 2, liveVersion: null },
    { isActive: false, version: 5, liveVersion: 3, neverLive: false, pendingChanges: 2 },
    { isActive: false, version: 3, liveVersion: 3, neverLive: false, pendingChanges: 0 },
    { isActive: true, version: 5, liveVersion: 3, neverLive: false, pendingChanges: 1 },
    { isActive: true, version: 3, liveVersion: 3, neverLive: false, pendingChanges: 0 },
    { isActive: true, version: 4, liveVersion: null, neverLive: false },
];
const STATES = ROWS.map((row) => liveStateOf(row));
const ACTIONS: GoLiveKind[] = ['publish', 'activate'];

const ready = (over: Partial<Readiness> = {}): Readiness => ({
    stepsComplete: { ok: true, issues: 0 },
    lastTest: { ok: true, at: '2026-11-01T10:00:00Z', version: 5, status: 'success' },
    aiAct: { required: false, status: 'not_required' },
    description: { ok: true },
    ...over,
});

const READINESS: (Readiness | undefined)[] = [
    undefined,
    ready(),
    ready({ lastTest: null }),
    ready({ lastTest: { ok: false, at: null, version: 4, status: 'error' } }),
    ready({ stepsComplete: { ok: false, issues: 1, firstIssue: { code: 'pin.edited_sample_blocks_activation' } } }),
    ready({ stepsComplete: { ok: false, issues: 3 }, description: { ok: false } }),
    ready({ stepsComplete: { ok: false, issues: 0 }, aiAct: { required: true, status: 'missing' } }),
    ready({ aiAct: { required: true, status: 'valid' }, lastTest: { ok: true, at: '2026-11-10T11:59:40Z', version: null, status: 'success' } }),
    ready({ aiAct: { required: true, status: 'prohibited' }, lastTest: { ok: true, at: '2026-11-10T09:15:00Z', version: 5, status: 'success' } }),
    ready({ aiAct: { required: true, status: 'not_required' }, lastTest: { ok: false, at: '2026-11-10T11:30:00Z', version: 5, status: 'failed' } }),
];

const NOW = Date.parse('2026-11-10T12:00:00Z');

describe('what going live says', () => {
    it.each(STATES.map((s, i) => [i, s] as const))('live state %i reads as the web reads it', (_i, live) => {
        for (const action of ACTIONS) {
            expect(goLiveSentence(live, action, t)).toBe(web.goLiveSentence(live, action, t));
            expect(putsNewVersionLive(live, action)).toBe(web.putsNewVersionLive(live, action));
        }
        for (const newVersion of [true, false]) expect(goLiveWords(live, newVersion, t)).toEqual(web.goLiveWords(live, newVersion, t));
    });

    it('asks for "anyway" exactly when the web does', () => {
        for (const readiness of READINESS) {
            for (const failed of [false, true]) {
                for (const saved of [true, false]) {
                    for (const version of [null, 4, 5, 6]) {
                        expect(untestedReason(readiness, failed, t, { saved, version })).toBe(web.untestedReason(readiness, failed, t, saved, version));
                    }
                }
            }
        }
    });

    it('says when the last test is of another version, in the web dialog’s words', () => {
        expect(testedOnText(ready({ lastTest: { ok: true, at: null, version: 4, status: 'success' } }), 5, t))
            .toBe('automations.golive.tested_on|The last test ran on v4, not on v5.');
        expect(testedOnText(ready(), 5, t)).toBeNull();
        expect(testedOnText(ready({ lastTest: null }), 5, t)).toBeNull();
        expect(testedOnText(ready(), null, t)).toBeNull();
    });
});

describe('the checklist', () => {
    beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(NOW));
    afterEach(() => jest.restoreAllMocks());

    it.each(READINESS.filter((r): r is Readiness => !!r).map((r, i) => [i, r] as const))('readiness %i lists the web’s rows', (_i, readiness) => {
        // The web's rows also carry the Settings section a row opens; the sheet opens none.
        for (const version of [null, 4, 5, 6]) {
            const theirs = checklist.readinessItems(readiness, t, undefined, version).map(({ key, state, label }) => ({ key, state, label }));
            expect(readinessItems(readiness, t, version, NOW)).toEqual(theirs);
        }
    });

    it('says how long ago as the web does', () => {
        for (const at of [null, '2026-11-10T12:00:00Z', '2026-11-10T11:59:01Z', '2026-11-10T11:01:00Z', '2026-11-10T09:00:00Z', '2026-11-07T12:00:00Z']) {
            expect(agoText(at, t, NOW)).toBe(checklist.agoText(at, t, NOW));
        }
    });
});

describe('the readiness answer', () => {
    // The web's reader of GET /:id/readiness (api/queries/automation/readiness.ts parseReadiness), cut
    // out with its helpers; its status list is one `const` line, pinned to the phone's by text.
    const READINESS_TS = 'api/queries/automation/readiness.ts';
    const statusLine = /const STATUSES: readonly AiActStatus\[\] = (\[[^\]]*\]);/.exec(webSourceText(READINESS_TS))?.[1] ?? '[]';
    const webStatuses: string[] = new Function(`return ${statusLine};`)();
    const statusOf = (v: unknown) => (webStatuses.includes(v as string) ? v : 'not_required');
    const webRead = loadWebFunctions<{ parseReadiness: (body: unknown) => Readiness & Record<string, unknown> }>(
        READINESS_TS, ['obj', 'str', 'dateOrNull', 'parseReadiness'], { statusOf },
    );
    // The fields the sheet reads, out of the web's fuller answer.
    const sheetFields = (r: ReturnType<typeof webRead.parseReadiness>): Readiness => ({
        stepsComplete: {
            ok: r.stepsComplete.ok, issues: r.stepsComplete.issues,
            firstIssue: r.stepsComplete.firstIssue ? { code: r.stepsComplete.firstIssue.code } : null,
        },
        lastTest: r.lastTest ? { ok: r.lastTest.ok, at: r.lastTest.at, version: r.lastTest.version, status: r.lastTest.status } : null,
        aiAct: { required: r.aiAct.required, status: r.aiAct.status },
        description: { ok: r.description.ok },
    });

    it('knows the web’s AI Act statuses', () => {
        expect(webStatuses).toEqual(['not_required', 'missing', 'valid', 'expired', 'outdated', 'prohibited']);
    });

    it.each([
        null,
        {},
        { stepsComplete: { ok: true, issues: 0 }, lastTest: null, aiAct: { required: false, status: 'not_required' }, description: { ok: true }, canActivate: true },
        { stepsComplete: { ok: false, issues: 1, firstIssue: { code: 'pin.edited_sample_blocks_activation', path: 'steps[s1]' } } },
        { stepsComplete: { ok: false, issues: [{ code: 'x' }, { code: 'y' }] }, lastTest: { ok: false, at: '2026-11-09T10:00:00Z', version: 4, status: 'error', runId: 'r2' }, aiAct: { required: true, status: 'missing' }, description: { ok: false } },
        { stepsComplete: { ok: 'yes', issues: 'many' }, lastTest: { ok: 1, at: 'not a date', version: '4', status: '' }, aiAct: { required: 'true', status: 'weird' }, description: null },
        { lastTest: 'nonsense', aiAct: { required: true, status: 'prohibited' } },
    ].map((b, i) => [i, b] as const))('answer %i reads as the web reads it', (_i, body) => {
        expect(readReadiness(body)).toEqual(sheetFields(webRead.parseReadiness(body)));
    });
});
