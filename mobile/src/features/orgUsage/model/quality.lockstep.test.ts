/** The Quality figures run beside agent-hub quality/qualityModel.ts and utils/terminationsModel.ts. */

import { loadWebModule, webSourceText } from '@/shared/testing/webModule';

import { TERMINATION_TYPES, approvalPct, isLargeInput, largeInputCount, typeCounts } from './quality';
import type { Termination } from './types';

interface WebRow {
    termination_type?: string;
    error_code?: string;
    attachment_bytes?: number;
    prompt_tokens?: number;
    completion_tokens?: number;
}

const model = loadWebModule<{
    approvalPct: (s: { total: number; thumbs_up: number; thumbs_down: number; with_comments: number }) => number | null;
    typeCounts: (by: Record<string, number> | undefined) => Record<string, number>;
    largeInputCount: (rows: WebRow[], showTokens: boolean) => number;
}>('pages/settings/usage/quality/qualityModel.ts');
const terminations = loadWebModule<{ TYPE_ORDER: string[]; isLargeInput: (r: WebRow, showTokens: boolean) => boolean }>('utils/terminationsModel.ts');

const row = (over: Partial<Termination>): Termination => ({
    id: 1, timestamp: '', type: 'max_tokens', person: null, agentId: null, agentName: null, model: null, errorCode: null, errorLine: null,
    promptTokens: 0, completionTokens: 0, attachmentBytes: 0, ...over,
});
const wire = (r: Termination): WebRow => ({
    termination_type: r.type, error_code: r.errorCode ?? undefined, attachment_bytes: r.attachmentBytes,
    prompt_tokens: r.promptTokens, completion_tokens: r.completionTokens,
});

describe('quality figures', () => {
    it('rates approval like the web', () => {
        for (const [up, down] of [[0, 0], [3, 1], [1, 3], [5, 0], [1, 2]] as const) {
            expect(approvalPct(up, down)).toBe(model.approvalPct({ total: up + down, thumbs_up: up, thumbs_down: down, with_comments: 0 }));
        }
    });

    it('counts the stops by type in the web’s order', () => {
        expect([...TERMINATION_TYPES]).toEqual(terminations.TYPE_ORDER);
        const cases: Record<string, number>[] = [{}, { max_tokens: 2, error: 1 }, { max_tokens: 1, max_iterations: 2, error: 3, aborted: 4 }];
        expect(typeCounts(undefined)).toEqual(model.typeCounts(undefined));
        for (const by of cases) {
            expect(typeCounts(by as Parameters<typeof typeCounts>[0])).toEqual(model.typeCounts(by));
        }
    });

    it('spots a stop caused by a large input like the web', () => {
        const rows = [
            row({}),
            row({ attachmentBytes: 300 * 1024 }),
            row({ promptTokens: 9000 }),
            row({ promptTokens: 90, completionTokens: 10 }),
            row({ promptTokens: 50, completionTokens: 50 }),
            row({ type: 'error', errorCode: 'E_LIMIT', promptTokens: 9000 }),
            row({ type: 'error', errorCode: 'context_overflow', promptTokens: 9000 }),
            row({ type: 'aborted', promptTokens: 90, completionTokens: 10 }),
        ];
        for (const showTokens of [true, false]) {
            for (const r of rows) expect(isLargeInput(r, showTokens)).toBe(terminations.isLargeInput(wire(r), showTokens));
            expect(largeInputCount(rows, showTokens)).toBe(model.largeInputCount(rows.map(wire), showTokens));
        }
    });

    it('draws the hero’s stop types in the web’s order', () => {
        expect(webSourceText('pages/settings/usage/quality/QualityHero.tsx')).toContain("const TYPES = ['max_tokens', 'max_iterations', 'error', 'aborted'] as const;");
    });
});
