import { describe, expect, it } from 'vitest';
import { varsForAction, varsForStep, varsReadByText } from './scopeVars';
import type { RunStep, RunnableAction } from './core';

/**
 * Which variables a server step or a background start carries (./scopeVars).
 *
 * The reproduction: a request-intake app keeps an AI analysis, a record with seven photos and
 * their findings, and two list results in its variables, then runs a multi-step action. Sending
 * every variable with every step puts all of that in each body; the step only reads the analysis.
 */

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

const photo = (i: number) => ({
    id: `0b6c8a52-1f0e-4f7a-9d1c-${String(i).padStart(12, '0')}`,
    name: `photo-${i}.jpg`, mimeType: 'image/jpeg', size: 2_400_000 + i,
    url: `/api/studio-apps/app1/data/attachments/0b6c8a52-1f0e-4f7a-9d1c-${String(i).padStart(12, '0')}`,
    question: 'Take a photo of the whole item from the front.',
    finding: 'Two rows of parts, labelled; no free space left. '.repeat(6),
});
const analysis = {
    summary: 'The existing setup is neatly labelled but full. '.repeat(40),
    groups: Array.from({ length: 17 }, (_, i) => ({ group: i + 1, label: `Group ${i + 1}`, kind: 'standard', note: 'Labelled, in use.' })),
    checks: Array.from({ length: 8 }, (_, i) => ({ check: `Check ${i + 1}`, status: 'to review', reason: 'Not visible on the photos. '.repeat(4) })),
};
const VARS = {
    request: { id: 'rec_1', customerEmail: 'person@example.test', status: 'in_review', photos: Array.from({ length: 7 }, (_, i) => photo(i + 1)) },
    analysis,
    priceList: Array.from({ length: 800 }, (_, i) => ({ sku: `SKU-${i}`, name: `Article ${i} with a fairly long description`, price: 12.5 + i, unit: 'piece' })),
    materialLines: Array.from({ length: 30 }, (_, i) => ({ sku: `SKU-${i}`, qty: 2, price: 12.5 + i })),
    activeTab: 'situation',
};

const AI_STEP: RunStep = { kind: 'ai_generate', prompt: 'Write a short quote text from this analysis: {{vars.analysis.summary}}', resultVar: 'quoteText' };
const SAVE_STEP: RunStep = { kind: 'update_record', tableId: 'tbl_requests', recordId: { kind: 'formula', expr: 'vars.request.id' }, values: { quote: { kind: 'formula', expr: 'vars.quoteText' } } };

describe('the variables a server step carries', () => {
    it('reproduction: every variable puts the body far past 64 KB; the step reads only the analysis', () => {
        const before = { stepIndex: 0, formValues: {}, vars: VARS };
        expect(bytes(before)).toBeGreaterThan(64 * 1024);
        // The bulk is the list held in a variable, not what the step reads.
        expect(bytes(VARS.priceList)).toBeGreaterThan(bytes(VARS.analysis) + bytes(VARS.request));

        const sent = varsForStep(VARS, AI_STEP);
        expect(Object.keys(sent)).toEqual(['analysis']);
        expect(bytes({ ...before, vars: sent })).toBeLessThan(16 * 1024);
    });

    it('a later step carries the result of an earlier one only when it reads it', () => {
        const withResult = { ...VARS, quoteText: 'Dear customer, …'.repeat(200) };
        expect(Object.keys(varsForStep(withResult, SAVE_STEP)).sort()).toEqual(['quoteText', 'request']);
        expect(Object.keys(varsForStep(withResult, { kind: 'send_email', to: { kind: 'static', value: 'a@example.test' } }))).toEqual([]);
    });

    it('reads a name in brackets, after ?., or as a bare prompt placeholder', () => {
        const vars = { 'Cost center': 1, rows: [1], who: 'x', other: 2 };
        expect(Object.keys(varsReadByText(vars, JSON.stringify({ expr: 'vars["Cost center"] + vars?.rows[0]', prompt: 'Hello {{who}}' }))).sort()).toEqual(['Cost center', 'rows', 'who']);
    });

    it('a step that reads the whole bag gets every variable', () => {
        for (const expr of ['keys(vars)', 'vars', 'vars[form.name]', 'get(vars, "x")']) {
            expect(varsReadByText(VARS, JSON.stringify({ expr }))).toBe(VARS);
        }
        expect(varsReadByText(VARS, JSON.stringify({ prompt: 'All values: {{ vars }}' }))).toBe(VARS);
    });

    it('a derived variable the step reads brings the variables its formula reads', () => {
        const variables = [
            { name: 'total', type: 'number', derived: { expr: 'sum(vars.materialLines, "price")' } },
            { name: 'activeTab', type: 'text', default: 'situation' },
        ];
        const sent = varsForStep(VARS, { kind: 'update_record', tableId: 't', values: { total: { kind: 'formula', expr: 'vars.total' } } }, variables);
        expect(Object.keys(sent)).toEqual(['materialLines']);
    });

    it('no variables: an empty bag', () => {
        expect(varsForStep(undefined, AI_STEP)).toEqual({});
    });
});

describe('the variables a background start carries', () => {
    it('the whole action and the actions it calls, nothing else', () => {
        const action: RunnableAction = { kind: 'sequence', background: true, steps: [AI_STEP, { kind: 'call_action', actionId: 'act_save' }] };
        const definition = { actions: { act_save: { kind: 'sequence', steps: [SAVE_STEP] }, act_other: { kind: 'sequence', steps: [{ kind: 'set_variable', name: 'x', value: { kind: 'formula', expr: 'vars.priceList' } }] } } };
        const sent = varsForAction(VARS, action, definition);
        expect(Object.keys(sent).sort()).toEqual(['analysis', 'request']);
        expect(bytes({ formValues: {}, vars: sent })).toBeLessThan(16 * 1024);
    });
});
