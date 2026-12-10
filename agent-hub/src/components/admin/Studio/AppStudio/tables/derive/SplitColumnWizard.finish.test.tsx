// "Split a column", steps 3 and 4: where the fields go (this table, or a details table when there
// are many), the list table of "Make a list of the values", the review with how many stored rows
// the rules fill (a dry run of the unsaved rules), and a table that is not saved yet. The server
// is the fake in @/test/splitWizardServer.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { stubSplitServer } from '@/test/splitWizardServer';
import SplitColumnWizard from './SplitColumnWizard';
import { deriveOf } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

const PARTS: ModelTable = {
    id: 'tbl_parts', key: 'parts', name: 'Parts',
    fields: [
        { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_s', key: 'supplier', name: 'Supplier', type: 'text' },
    ],
};
const COUNTS: Array<[string, number]> = [['TORVEL RD5 11SPD', 40], ['MERLOK BELL', 2]];
const SPEEDS = { id: 'dr_speed01', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] };
const ONE = { rules: [SPEEDS], fields: [{ key: 'speeds', name: 'Speeds', type: 'number' }], fill: { speeds: 0.5 }, sampled: 2 };
const WORDS = ['frame', 'fork', 'brake', 'chain', 'saddle', 'pedal', 'grip', 'light'];
const MANY = {
    rules: WORDS.map((w, i) => ({ id: `dr_word00${i}`, kind: 'keywords', from: 'description', target: `has_${w}`, cases: [{ value: 'yes', patterns: [w] }] })),
    fields: WORDS.map((w) => ({ key: `has_${w}`, name: `Has ${w}`, type: 'select', options: ['yes'] })),
    fill: {}, sampled: 2,
};

afterEach(() => { vi.unstubAllGlobals(); });

async function toStep(n: number, props: Partial<Parameters<typeof SplitColumnWizard>[0]> = {}) {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(withQueryClient(
        <SplitColumnWizard appId="app1" tables={[PARTS]} request={{ tableId: 'tbl_parts', from: 'description' }} isSaved onApply={onApply} onClose={vi.fn()} {...props} />,
    ));
    if (props.isSaved !== false) await screen.findByTestId('sample-values');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    if (props.isSaved !== false) await screen.findByTestId('proposal-grid');
    for (let step = 3; step <= n; step += 1) await user.click(screen.getByRole('button', { name: 'Next' }));
    return { user, onApply };
}

describe('SplitColumnWizard, steps 3 and 4', () => {
    it('puts a few fields on this table, and the review counts the stored rows the unsaved rules fill', async () => {
        const calls = stubSplitServer({ counts: COUNTS, proposals: [ONE], dryRun: { dryRun: true, rows: 9000, total: 9000, wouldChange: 8214, sample: [], errors: 0 } });
        const { user, onApply } = await toStep(3);
        expect(screen.getByText('The new fields go on this table, next to the column they come from.')).toBeTruthy();
        expect(screen.queryByRole('radio', { name: /A separate details table/ })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Next' }));
        const review = screen.getByTestId('split-review');
        expect(within(review).getByText('Parts: Speeds (Number)')).toBeTruthy();
        expect(within(review).getByText('Speeds: found in Description')).toBeTruthy();
        expect(await screen.findByText(`Fills values in ${(8214).toLocaleString()} of ${(9000).toLocaleString()} stored rows.`)).toBeTruthy();
        const dry = calls.find((c) => c.url.endsWith('/derive/run'));
        expect(dry?.body).toMatchObject({ dryRun: true, rules: [expect.objectContaining({ id: 'dr_speed01' })], fields: expect.arrayContaining([expect.objectContaining({ key: 'speeds', type: 'number' })]) });
        await user.click(screen.getByRole('button', { name: 'Add to the model' }));
        expect(deriveOf(onApply.mock.calls[0][0][0]).map((r) => r.target)).toEqual(['speeds']);
    }, 10_000);

    it('offers a details table when there are many fields, and moves the fields and their rules into it', async () => {
        stubSplitServer({ counts: COUNTS, proposals: [MANY] });
        const { user, onApply } = await toStep(3);
        await user.click(screen.getByRole('radio', { name: /A separate details table/ }));
        expect((screen.getByLabelText('Name of the details table') as HTMLInputElement).value).toBe('Parts details');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(within(screen.getByTestId('split-review')).getByText('Parts details')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Add to the model' }));
        const [parts, details] = onApply.mock.calls[0][0] as ModelTable[];
        expect(parts.fields?.map((f) => f.key)).toEqual(['description', 'supplier']);
        expect(deriveOf(parts)).toEqual([]);
        expect(details.fields?.[0]).toMatchObject({ type: 'relation', unique: true, relation: { table: 'tbl_parts', onDelete: 'cascade' } });
        expect(details.fields?.slice(1).map((f) => f.key)).toEqual(WORDS.map((w) => `has_${w}`));
        expect(parts.deriveDetails).toEqual([expect.objectContaining({ destination: { kind: 'details', table: details.id, link: details.fields?.[0].id }, rules: expect.any(Array) })]);
    }, 10_000);

    it('keeps "Make a list of the values" behind its own button: a table of the distinct values with its link rule', async () => {
        stubSplitServer({ counts: [['Torvel', 3], ['Vantro', 1]], column: 'supplier', proposals: [ONE] });
        const { user, onApply } = await toStep(3, { request: { tableId: 'tbl_parts', from: 'supplier' } });
        await user.click(screen.getByRole('button', { name: 'Make a list of the values' }));
        await user.click(screen.getByRole('checkbox', { name: 'A table of the values of Supplier' }));
        const name = screen.getByLabelText('Name of the table for Supplier');
        await user.clear(name);
        await user.type(name, 'Suppliers');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(screen.getByRole('button', { name: 'Add to the model' }));
        const [parts, suppliers] = onApply.mock.calls[0][0] as ModelTable[];
        expect(suppliers).toMatchObject({ name: 'Suppliers' });
        expect(deriveOf(parts).map((r) => r.kind)).toEqual(['regex', 'link']);
    }, 10_000);
});

describe('SplitColumnWizard on a table that is not saved yet', () => {
    it('proposes from the file sample and tries the rules on it, and counts no stored rows', async () => {
        const calls = stubSplitServer({ proposals: [ONE] });
        const user = userEvent.setup();
        const rows = [{ description: 'TORVEL RD5 11SPD' }, { description: 'MERLOK BELL' }];
        render(withQueryClient(
            <SplitColumnWizard appId="app1" tables={[PARTS]} request={{ tableId: 'tbl_parts', from: 'description', rows }} isSaved={false} onApply={vi.fn()} onClose={vi.fn()} />,
        ));
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await screen.findByTestId('proposal-grid');
        expect(calls.find((c) => c.url.endsWith('/derive/propose'))?.body).toEqual({ from: 'description', rows, mode: 'static' });
        expect(await screen.findByText('11', { selector: 'td' }, { timeout: 3000 })).toBeTruthy();
        expect(screen.queryByText('The preview shows once this table is saved.')).toBeNull();
        for (let step = 3; step <= 4; step += 1) await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(screen.getByTestId('split-review')).toBeTruthy();
        expect(calls.some((c) => c.url.endsWith('/derive/run') || c.url.endsWith('/data/query'))).toBe(false);
    }, 10_000);

    it('in an app that is not saved yet: takes typed examples, asks the model nothing, and adds a field by hand into its editor', async () => {
        const calls = stubSplitServer({});
        const user = userEvent.setup();
        render(withQueryClient(
            <SplitColumnWizard appId={null} tables={[PARTS]} request={{ tableId: 'tbl_parts', from: 'description' }} isSaved={false} onApply={vi.fn()} onClose={vi.fn()} />,
        ));
        await user.type(screen.getByLabelText(/Type a few examples/), 'TORVEL 11SPD{enter}MERLOK BELL');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(screen.getByText('The preview shows once this table is saved.')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Add a field' }));
        await user.type(screen.getByLabelText('Name of the new field'), 'Speeds');
        await user.click(screen.getByRole('button', { name: 'Add field' }));
        const editor = screen.getByTestId('field-editor');
        await user.type(within(editor).getByLabelText(/Patterns, one per line/), '(\\d+)SPD');
        expect(within(editor).queryByRole('button', { name: 'Find it for me' })).toBeNull();
        await user.click(within(editor).getByRole('button', { name: 'All fields' }));
        expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(false);
        expect(calls).toHaveLength(0);
    }, 10_000);
});
