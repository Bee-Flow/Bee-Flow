// "Split a column" with the "Formula" way: step 2 is a formula editor whose object's keys are the
// fields, worked out on the sample values in the browser as it is typed, "Let the AI write it" asks
// for a formula (mode formula), and the result is one formula rule with its new fields. The server
// is the fake in @/test/splitWizardServer.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { stubSplitServer } from '@/test/splitWizardServer';
import SplitColumnWizard from './SplitColumnWizard';
import type { ModelTable } from '../tablesManagerModel';

const PARTS: ModelTable = {
    id: 'tbl_parts', key: 'parts', name: 'Parts',
    fields: [
        { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_m', key: 'maker', name: 'Maker', type: 'text' },
    ],
};
const COUNTS: Array<[string, number]> = [['TORVEL 310.04 SWITCH 2P 16A WHITE', 40], ['VANTRO socket 10A', 12]];
const AI_FORMULA = '{ maker: word(value, 1), current_a: unit(value, "A") }';
const ANSWER = {
    rules: [{ id: 'dr_ai000001', kind: 'formula', from: 'description', formula: AI_FORMULA, targets: ['maker', 'current_a'] }],
    fields: [{ key: 'current_a', name: 'Current (A)', type: 'number' }],
    fill: { maker: 1, current_a: 1 }, sampled: 2, dropped: [],
};

afterEach(() => { vi.unstubAllGlobals(); });

async function toFormula() {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(withQueryClient(
        <SplitColumnWizard appId="app1" tables={[PARTS]} request={{ tableId: 'tbl_parts', from: 'description' }} isSaved onApply={onApply} onClose={vi.fn()} />,
    ));
    await screen.findByTestId('sample-values');
    await user.click(screen.getByRole('radio', { name: 'Formula' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    return { user, onApply };
}

const previewRows = () => within(screen.getByTestId('formula-preview')).getAllByRole('row').map((r) => within(r).queryAllByRole('cell').map((c) => c.textContent));

describe('SplitColumnWizard, the Formula way', () => {
    it('shows what the formula gives on the sample values as it is typed, without asking the AI', async () => {
        const calls = stubSplitServer({ counts: COUNTS });
        const { user } = await toFormula();
        expect(screen.getByTestId('formula-step')).toBeTruthy();
        expect(calls.some((c) => c.url.endsWith('/derive/propose'))).toBe(false);
        const editor = screen.getByLabelText('Formula (value is the text of the column)');
        await user.clear(editor);
        await user.click(editor);
        await user.paste('{ code: hasDigit(word(value, 2)) ? word(value, 2) : null, poles: unit(value, "P") }');
        expect(previewRows().slice(1)).toEqual([
            ['TORVEL 310.04 SWITCH 2P 16A WHITE', '310.04', '2'],
            ['VANTRO socket 10A', '–', '–'],
        ]);
        expect((screen.getByLabelText('Type of poles') as HTMLSelectElement).value).toBe('number');
        await user.paste(' +');
        expect(screen.getByTestId('formula-error').textContent).toMatch(/^The formula cannot be read/);
        expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true);
    });

    it('lets the AI write it, and adds one formula rule with the new fields to the model', async () => {
        const calls = stubSplitServer({ counts: COUNTS, proposals: [ANSWER] });
        const { user, onApply } = await toFormula();
        await user.click(screen.getByRole('button', { name: 'Let the AI write it' }));
        await screen.findByDisplayValue(AI_FORMULA);
        expect(calls.find((c) => c.url.endsWith('/derive/propose'))?.body).toEqual({ from: 'description', mode: 'formula' });
        expect(screen.getByText('Maker: a field the table has')).toBeTruthy();
        expect((screen.getByLabelText('Name of current_a') as HTMLInputElement).value).toBe('Current (A)');
        expect(previewRows()[1]).toEqual(['TORVEL 310.04 SWITCH 2P 16A WHITE', 'TORVEL', '16']);

        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(screen.getByRole('button', { name: 'Add to the model' }));
        const table = onApply.mock.calls[0][0][0] as ModelTable;
        expect(table.derive).toEqual([expect.objectContaining({ kind: 'formula', from: 'description', formula: AI_FORMULA, targets: ['maker', 'current_a'] })]);
        expect((table.fields || []).map((f) => [f.key, f.name, f.type])).toEqual([
            ['description', 'Description', 'text'], ['maker', 'Maker', 'text'], ['current_a', 'Current (A)', 'number'],
        ]);
    }, 10_000);
});
