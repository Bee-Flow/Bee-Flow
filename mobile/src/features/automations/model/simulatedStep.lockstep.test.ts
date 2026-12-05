/**
 * DIFFERENTIAL lockstep: simulatedStep.ts against the web builder's
 * flow/simulatedStep.ts, run side by side over the marker cases of the web's
 * own simulatedStep.test.ts (and a few more), plus, by text, the line the
 * web's run timeline writes for a held-back step.
 */

import { loadWebModule, webSourceText } from '@/shared/testing/webModule';

import { isSimulatedWrite, simulatedLine, simulatedResultText, simulatedWriteKind, type SimulatedKind, type SimulatedStepInput } from './simulatedStep';

interface WebSimulated {
    simulatedWriteKind: (step: unknown) => SimulatedKind | null;
    isSimulatedWrite: (step: unknown) => boolean;
    simulatedResultText: (kind: SimulatedKind, t: (key: string, fallback: string) => string) => string;
}

const web = loadWebModule<WebSimulated>('components/automation/Builder/flow/simulatedStep.ts');

const row = (stepType: string, output: unknown, status = 'success') => ({ stepType, status, output });

const CASES: (SimulatedStepInput | null)[] = [
    row('notification', { _dryRun: true, wouldNotify: ['bell'] }),
    row('http_request', { status: 200, ok: true, body: '{}', data: {}, _dryRun: true, _dryRunSynthesised: true, _dryRunFallback: null }),
    row('http_request', { _dryRun: true, _dryRunFallback: 'guardrail_block' }),
    row('integration_action', { id: 'sample', _dryRunSynthesised: true, _dryRunFallback: null }),
    row('knowledge_write', { written: false, wouldWrite: true, _dryRunSynthesised: true, _dryRunFallback: null }),
    row('datatable', { row: { a: 1 }, id: null, created: true, updated: 0, _dryRunSynthesised: true }),
    row('datatable', { deleted: 0, _dryRunSynthesised: true }),
    row('generate_document', { fileName: 'a.docx', _dryRun: true, _dryRunSynthesised: true, _dryRunFallback: null }),
    row('fill_document', { _dryRun: true, _dryRunSynthesised: true, _dryRunFallback: null }),
    row('integration_action', { items: [], _dryRunSynthesised: true, _dryRunFallback: 'not_connected' }),
    row('integration_action', { items: [], _dryRunSynthesised: true, _dryRunFallback: 'synthetic_input' }),
    row('datatable', { rows: [], returned: 0, count: 0, found: false, _dryRunSynthesised: true, _pendingTable: 'pending:1' }),
    row('http_request', { status: 200, ok: true, data: { a: 1 } }),
    row('notification', { delivered: ['bell'] }),
    row('table', { rows: [], _dryRun: true }),
    row('integration_action', { skipped: 'Not simulated', _dryRunSynthesised: true, _dryRunFallback: 'not_permitted' }, 'skipped'),
    row('notification', { _dryRun: true }, 'error'),
    row('notification', null),
    row('integration_action', [{ _dryRunSynthesised: true }]),
    row('knowledge_write', { _dryRunSynthesised: true, _dryRunFallback: 'live_failed' }),
    { status: 'success', output: { _dryRun: true } },
    null,
];

const english = (_key: string, fallback: string, params?: Record<string, string>) =>
    fallback.replace(/\{(\w+)\}/g, (_, k: string) => params?.[k] ?? '');

describe('simulatedStep', () => {
    it('reads the web module at all', () => {
        expect(web.simulatedWriteKind(row('notification', { _dryRun: true }))).toBe('send');
    });

    it.each(CASES.map((c, i) => [i, c] as const))('case %i reads as the web reads it', (_i, step) => {
        expect(simulatedWriteKind(step)).toBe(web.simulatedWriteKind(step));
        expect(isSimulatedWrite(step)).toBe(web.isSimulatedWrite(step));
    });

    it('says what did not happen in the web’s words', () => {
        for (const kind of ['send', 'write', 'act'] as const) expect(simulatedResultText(kind, english)).toBe(web.simulatedResultText(kind, english));
    });

    it('words the held-back line as the web run timeline does', () => {
        const timeline = webSourceText('components/automation/Builder/runs/RunTimeline.tsx');
        expect(timeline).toContain("t('runs.timeline.simulated', 'Simulated: {what}', { what: simulatedResultText(held, t) })");
        expect(simulatedLine('send', english)).toBe('Simulated: not sent');
    });
});
