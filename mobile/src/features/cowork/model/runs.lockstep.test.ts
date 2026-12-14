/**
 * A task's runs held to the web's: agent-hub components/cowork/task/coworkRunModel.ts (runStatus, runLine, runReason,
 * runMarkdown, runFailed), run beside the port on runs read through the phone's reader.
 */

import { parseJsonText } from '@/shared/expr';
import { loadWebModule } from '@/shared/testing/webModule';

import { runFailed, runLine, runMarkdown, runReason, runStatus } from './runs';
import { readRuns } from '../api/readers';

type T = (key: string, fallback: string, params?: Record<string, unknown>) => string;
const t: T = (_k, en, params) => en.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m));

const web = loadWebModule<Record<string, (...args: unknown[]) => unknown>>('components/cowork/task/coworkRunModel.ts', { parseJsonText });

const run = (over: Record<string, unknown>) => ({
    id: 'r', status: 'success', result: null, error: null, startedAt: '2026-12-01T08:00:00.000Z', finishedAt: null, createdAt: null,
    review: null, plain: null, producedOutput: null, planId: null, ...over,
});
const review = (resolution: string | null) => ({ reason: '**Check** the [invoice](https://x.example) total', question: 'Is it right?', summary: null, resolution });

const RUNS = [
    run({ status: 'running' }),
    run({ status: 'waiting' }),
    run({ status: 'awaiting_approval' }),
    run({ status: 'needs_review', review: review(null) }),
    run({ status: 'success', review: review('answered'), result: 'Sent it.' }),
    run({ status: 'error', error: 'ECONNRESET at 10.0.0.1' }),
    run({ status: 'error', plain: 'Step “Read mail” could not sign in to Outlook.' }),
    run({ status: 'incomplete' }),
    run({ status: 'timeout' }),
    run({ status: 'stopped' }),
    run({ status: 'stopped', producedOutput: true, result: 'Half a list' }),
    run({ status: 'success', producedOutput: false }),
    run({ status: 'success', producedOutput: true, outcome: { kind: 'nothing_to_do' }, result: 'No messages need attention.' }),
    run({ status: 'success', result: '# Digest\n\n- one\n- two\nthree\n\n```\na\nb\n```' }),
    run({ status: 'success', result: '{"answer":"## From the AI\\nline one\\nline two"}' }),
    run({ status: 'success', result: '{"answer":"  "}' }),
    run({ status: 'success', result: '   ' }),
    run({ status: 'success' }),
];

describe('the runs of a task', () => {
    it('have the web status, line, reason and Markdown', () => {
        for (const raw of RUNS) {
            const [mine] = readRuns({ runs: [raw], total: 1 });
            if (!mine) throw new Error('no run read');
            expect([runStatus(mine), runFailed(mine), runMarkdown(mine)]).toEqual([web.runStatus?.(raw), web.runFailed?.(raw), web.runMarkdown?.(raw)]);
            expect(runLine(mine, t)).toBe(web.runLine?.(raw, t));
            expect(runReason(mine, t)).toBe(web.runReason?.(raw, t));
        }
    });
});
