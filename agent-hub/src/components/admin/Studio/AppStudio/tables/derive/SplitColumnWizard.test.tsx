// "Split a column", steps 1 and 2: the column's most frequent values with their counts and the
// goal, then the proposal that arrives as step 2 opens, shown as a grid on the sample values,
// improved for the values a field was not found in, and a field opened in its editor. The server
// is the fake in @/test/splitWizardServer.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { jsonResponse } from '@/test/recordingFetch';
import { stubSplitServer } from '@/test/splitWizardServer';
import SplitColumnWizard from './SplitColumnWizard';
import type { ModelTable } from '../tablesManagerModel';

const PARTS: ModelTable = {
    id: 'tbl_parts', key: 'parts', name: 'Parts',
    fields: [
        { id: 'fld_a', key: 'article', name: 'Article', type: 'number' },
        { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_s', key: 'supplier', name: 'Supplier', type: 'text' },
    ],
};
const COUNTS: Array<[string, number]> = [['TORVEL RD5 11SPD', 40], ['VANTRO CITY 8SPD', 12], ['TORVEL 3 SPEED', 3], ['MERLOK BELL', 2]];
const SPEEDS = { id: 'dr_speed01', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] };
const MAKER = { id: 'dr_maker01', kind: 'keywords', from: 'description', target: 'maker', cases: [{ value: 'TORVEL', patterns: ['TORVEL'] }, { value: 'VANTRO', patterns: ['VANTRO'] }] };
const PROPOSAL = {
    rules: [SPEEDS, MAKER],
    fields: [{ key: 'speeds', name: 'Speeds', type: 'number' }, { key: 'maker', name: 'Maker', type: 'select', options: ['TORVEL', 'VANTRO'] }],
    fill: { speeds: 0.5, maker: 0.75 }, sampled: 400,
    notFound: { speeds: { count: 200, values: ['TORVEL 3 SPEED', 'MERLOK BELL'] }, maker: { count: 100, values: ['MERLOK BELL'] } },
    dropped: [],
};

afterEach(() => { vi.unstubAllGlobals(); });

function open(props: Partial<Parameters<typeof SplitColumnWizard>[0]> = {}) {
    const onApply = vi.fn();
    render(withQueryClient(
        <SplitColumnWizard appId="app1" tables={[PARTS]} request={{ tableId: 'tbl_parts', from: 'description' }} isSaved onApply={onApply} onClose={vi.fn()} {...props} />,
    ));
    return { onApply };
}

describe('SplitColumnWizard, step 1', () => {
    it('lists the most frequent stored values with their counts, offers only text columns, and takes a goal from a chip', async () => {
        const user = userEvent.setup();
        const calls = stubSplitServer({ counts: COUNTS });
        open();
        const values = await screen.findByTestId('sample-values');
        expect(within(values).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['TORVEL RD5 11SPD40', 'VANTRO CITY 8SPD12', 'TORVEL 3 SPEED3', 'MERLOK BELL2']);
        expect(calls[0].url).toContain('/api/studio-apps/app1/data/query');
        expect(calls[0].body).toMatchObject({ tableId: 'tbl_parts', aggregate: { groupBy: [{ field: 'description' }], aggregates: [{ fn: 'count', as: 'n' }] } });
        const columns = within(screen.getByLabelText('The column to split')).getAllByRole('option').map((o) => o.textContent);
        expect(columns).toEqual(['Choose a field…', 'Description', 'Supplier']);
        expect(screen.getByRole('radio', { name: 'Fixed rules (no AI)' })).toHaveProperty('checked', true);
        expect(screen.queryByLabelText(/What do you want to get out of it/)).toBeNull();
        await user.click(screen.getByRole('radio', { name: 'AI proposal' }));
        await user.click(screen.getByRole('button', { name: 'size' }));
        await user.click(screen.getByRole('button', { name: 'material' }));
        expect((screen.getByLabelText(/What do you want to get out of it/) as HTMLInputElement).value).toBe('size, material');
    });

    it('from the import set-up it counts the file values and reads no stored rows', () => {
        const calls = stubSplitServer({});
        open({ request: { tableId: 'tbl_parts', from: 'description', rows: [{ description: 'VANTRO CITY 8SPD' }, { description: 'MERLOK BELL' }, { description: 'MERLOK BELL' }, { description: '' }] } });
        const values = screen.getByTestId('sample-values');
        expect(within(values).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['MERLOK BELL2', 'VANTRO CITY 8SPD1']);
        expect(calls).toHaveLength(0);
    });
});

describe('SplitColumnWizard, step 2', () => {
    it('proposes as the step opens and shows the fields on the sample values, with name, type, fill and the found text marked', async () => {
        const user = userEvent.setup();
        const calls = stubSplitServer({ counts: COUNTS, proposals: [PROPOSAL] });
        open();
        await screen.findByTestId('sample-values');
        await user.click(screen.getByRole('radio', { name: 'AI proposal' }));
        await user.type(screen.getByLabelText(/What do you want to get out of it/), 'speeds and maker');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        const grid = await screen.findByTestId('proposal-grid');
        expect(calls.find((c) => c.url.endsWith('/derive/propose'))?.body).toEqual({ from: 'description', goal: 'speeds and maker' });
        expect(within(grid).getByRole('button', { name: 'Edit the field Speeds' }).textContent).toBe('SpeedsNumber · found in 50% of 400 values');
        expect(within(grid).getByRole('button', { name: 'Edit the field Maker' }).textContent).toContain('Select');
        await screen.findByText('11', { selector: 'td' }, { timeout: 3000 });
        const marks = within(grid).getAllByText((_c, el) => el?.tagName === 'MARK').map((m) => m.textContent);
        expect(marks).toEqual(expect.arrayContaining(['TORVEL', '11', 'VANTRO', '8']));
        expect(screen.queryByText(/←/)).toBeNull();
    }, 10_000);

    it('improves a field with the values it was not found in, as a fallback rule, and counts again', async () => {
        const user = userEvent.setup();
        const better = { rules: [{ id: 'dr_more001', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+) SPEED'] }], fields: [], fill: { speeds: 0.01 }, sampled: 400 };
        const calls = stubSplitServer({ counts: COUNTS, proposals: [PROPOSAL, better] });
        const { onApply } = open();
        await screen.findByTestId('sample-values');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(await screen.findByText('Speeds: not found (200)')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Improve Speeds' }));
        expect(await screen.findByText('Speeds: not found (199)', {}, { timeout: 3000 })).toBeTruthy();
        expect(calls.filter((c) => c.url.endsWith('/derive/propose'))[1].body).toEqual({ from: 'description', targets: ['speeds'], unmatched: ['TORVEL 3 SPEED', 'MERLOK BELL'] });

        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(screen.getByRole('button', { name: 'Add to the model' }));
        const rules = onApply.mock.calls[0][0][0].derive;
        expect(rules.map((r: { id: string }) => r.id)).toEqual(['dr_speed01', 'dr_more001', 'dr_maker01']);
        expect(rules[1].when).toEqual({ field: 'speeds', op: 'isNull' });
    }, 10_000);

    it('opens a field from its column: name, type and the way it is found in plain words, a formula behind Advanced', async () => {
        const user = userEvent.setup();
        stubSplitServer({ counts: COUNTS, proposals: [PROPOSAL] });
        const { onApply } = open();
        await screen.findByTestId('sample-values');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(await screen.findByRole('button', { name: 'Edit the field Speeds' }));
        const editor = screen.getByTestId('field-editor');
        expect((within(editor).getByRole('radio', { name: 'Find a number or code in the text' }) as HTMLInputElement).checked).toBe(true);
        expect(within(editor).queryByRole('radio', { name: 'Work it out with a formula' })).toBeNull();
        await user.click(within(editor).getByRole('button', { name: 'Advanced' }));
        expect(within(editor).getByRole('radio', { name: 'Work it out with a formula' })).toBeTruthy();
        const name = within(editor).getByLabelText('Name');
        await user.clear(name);
        await user.type(name, 'Gears');
        await user.click(within(editor).getByRole('button', { name: 'All fields' }));
        expect(screen.getByRole('button', { name: 'Edit the field Gears' })).toBeTruthy();

        for (let i = 0; i < 2; i += 1) await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(screen.getByRole('button', { name: 'Add to the model' }));
        const fields = onApply.mock.calls[0][0][0].fields;
        expect(fields.find((f: { key: string }) => f.key === 'speeds')).toMatchObject({ name: 'Gears', type: 'number' });
        expect(fields.find((f: { key: string }) => f.key === 'maker')).toMatchObject({ type: 'select', options: ['TORVEL', 'VANTRO'] });
    }, 10_000);

    it('a field whose rule is edited no longer shows the proposal\'s numbers but what the rule finds in the samples now', async () => {
        const user = userEvent.setup();
        stubSplitServer({ counts: COUNTS, proposals: [PROPOSAL] });
        open();
        await screen.findByTestId('sample-values');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(await screen.findByRole('button', { name: 'Edit the field Speeds' }));
        const editor = screen.getByTestId('field-editor');
        expect(await within(editor).findByText('found in 50% of 400 values', {}, { timeout: 3000 })).toBeTruthy();
        const patterns = within(editor).getByLabelText(/Patterns, one per line/);
        await user.clear(patterns);
        await user.type(patterns, 'NOWHERE');
        expect(await within(editor).findByText('found in 0% of the 4 samples', {}, { timeout: 3000 })).toBeTruthy();
        expect(within(editor).queryByText('found in 50% of 400 values')).toBeNull();
        await user.click(within(editor).getByRole('button', { name: 'All fields' }));
        expect(screen.queryByText(/Speeds: not found/)).toBeNull();
    }, 10_000);

    it('names the rules the proposal left out by field and kind, not with the server\'s English sentence', async () => {
        const user = userEvent.setup();
        const reason = 'A proposal holds only regex, keywords, split and map rules.';
        stubSplitServer({ counts: COUNTS, proposals: [{ ...PROPOSAL, dropped: [{ target: 'speeds', kind: 'code', reason }] }] });
        open();
        await screen.findByTestId('sample-values');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(await screen.findByText('1 proposed rules could not be used'));
        expect(screen.getByText('Speeds: Work it out with a script')).toBeTruthy();
        expect(screen.queryByText(reason)).toBeNull();
    });

    it('adds a field by hand when the model gives no proposal', async () => {
        const user = userEvent.setup();
        const calls = stubSplitServer({ counts: COUNTS, proposals: [jsonResponse({ error: 'No AI model is configured for this workspace.' }, 503)] });
        open();
        await screen.findByTestId('sample-values');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
        await user.click(screen.getByRole('button', { name: 'Add one by hand' }));
        await user.type(screen.getByLabelText('Name of the new field'), 'Speeds');
        await user.click(screen.getByRole('button', { name: 'Add field' }));
        const editor = screen.getByTestId('field-editor');
        await user.type(within(editor).getByLabelText(/Patterns, one per line/), '(\\d+)SPD');
        await user.click(within(editor).getByRole('button', { name: 'All fields' }));
        expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(false);
        expect(calls.filter((c) => c.url.endsWith('/derive/propose'))).toHaveLength(1);
    }, 10_000);

    it('"Add a field" asks what it should find and proposes for it', async () => {
        const user = userEvent.setup();
        const calls = stubSplitServer({ counts: COUNTS, proposals: [PROPOSAL, { rules: [], fields: [], fill: {} }] });
        open();
        await screen.findByTestId('sample-values');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await screen.findByTestId('proposal-grid');
        await user.click(screen.getByRole('button', { name: 'Add a field' }));
        await user.type(screen.getByLabelText('What should it find?'), 'the frame size');
        await user.click(screen.getByRole('button', { name: 'Find it' }));
        await vi.waitFor(() => expect(calls.filter((c) => c.url.endsWith('/derive/propose'))).toHaveLength(2));
        expect(calls.filter((c) => c.url.endsWith('/derive/propose'))[1].body).toEqual({ from: 'description', goal: 'the frame size' });
    });
});
