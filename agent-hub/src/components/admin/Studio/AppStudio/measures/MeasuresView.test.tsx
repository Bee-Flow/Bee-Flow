import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonAnswer } from '@/test/http';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import MeasurePicker from './MeasurePicker';
import MeasuresView from './MeasuresView';
import type { MeasuresBindingDraft } from './measuresModel';

const MODEL = {
    roles: [{ key: 'manager' }, { key: 'member' }],
    tables: [
        { key: 'orders', name: 'Orders', fields: [{ key: 'amount', type: 'number' }, { key: 'ordered_on', type: 'date' }] },
        { id: 'tbl_stf001', key: 'staff', name: 'Staff', fields: [{ key: 'salary', type: 'number', access: { read: ['manager'] } }] },
    ],
    measures: [
        { id: 'msr_000001', key: 'revenue', name: 'Revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on' },
        // Named by the table's id: it still belongs under Staff.
        { id: 'msr_000011', key: 'salary_total', name: 'Salaries', table: 'tbl_stf001', agg: { fn: 'sum', field: 'salary' }, format: { style: 'currency', currency: 'EUR', decimals: 2 } },
        { id: 'msr_000013', key: 'margin', name: 'Margin', calc: 'revenue - cost_total' },
    ],
};
// The server's answer decides who cannot see a measure; the view never works it out.
const HIDDEN = { manager: [], member: ['salary_total'], public: ['margin', 'salary_total'] };

beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonAnswer({ model: MODEL, modelVersion: 3, hiddenMeasures: HIDDEN })));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('MeasuresView', () => {
    it('passes only the chosen table and its base measure descriptors into a new report', async () => {
        const onDashboard = vi.fn();
        const user = userEvent.setup();
        renderWithClient(<MeasuresView appId="app1" onDashboard={onDashboard} />);
        await user.click(await screen.findByRole('button', { name: 'Create report for Staff' }));
        expect(onDashboard).toHaveBeenCalledWith({
            id: 'tbl_stf001', name: 'Staff', fields: [{ key: 'salary', type: 'number' }],
            metrics: [{ key: 'salary_total', name: 'Salaries' }],
        });
        expect(screen.getAllByRole('button', { name: /Create report for/ })).toHaveLength(1);
    });

    it('lists the measures per table, calculations last', async () => {
        renderWithClient(<MeasuresView appId="app1" />);
        const rows = await screen.findAllByTestId('measure-row');
        // The rule in words, never sum(amount); a calculation keeps its formula.
        expect(rows.map((r) => r.textContent)).toEqual(['RevenueAdds up a number · amount', 'SalariesAdds up a number · salary', 'Marginrevenue - cost_total']);
        expect(screen.getByText('Calculations')).toBeTruthy();
        // The view is the Measures tab of Data: its heading says so, not the name the area had before.
        expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Measures');
    });

    it('searches by underlying field and preserves the selection when a filter clears', async () => {
        const user = userEvent.setup();
        renderWithClient(<MeasuresView appId="app1" />);
        const search = await screen.findByRole('searchbox');
        await user.type(search, 'salary');
        expect(screen.getByTestId('measure-row')).toHaveTextContent('Salaries');
        await user.click(screen.getByRole('checkbox', { name: 'Select Salaries' }));
        await user.clear(search);
        expect(screen.getAllByTestId('measure-row')).toHaveLength(3);
        expect(screen.getByRole('checkbox', { name: 'Select Salaries' })).toBeChecked();
    });

    it('"Edit" drafts a request with the measure as its context; the panel has one AI button', async () => {
        const user = userEvent.setup();
        const askAi = vi.fn();
        renderWithClient(
            <EditorChromeContext.Provider value={{ askAi }}>
                <MeasuresView appId="app1" />
            </EditorChromeContext.Provider>,
        );
        await user.click(await screen.findByRole('button', { name: /Salaries/ }));
        const panel = await screen.findByTestId('measure-detail');
        // The salary is read by managers only: the server hides the measure from members and the public.
        expect(panel.textContent).toMatch(/Hidden from\s*member, visitors without an account/);
        expect(screen.getByTestId('measure-detail-head').textContent).toBe('Measure');
        expect(panel.textContent).toMatch(/Format\s*Amount in EUR, 2 decimals/);
        // The one AI button sits in the drawer's head, not in its body.
        const drawer = screen.getByRole('dialog', { name: 'Salaries' });
        expect(panel.contains(within(drawer).getByRole('button', { name: 'Edit' }))).toBe(false);
        expect(within(drawer).getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
        await user.click(within(drawer).getByRole('button', { name: 'Edit' }));
        expect(askAi).toHaveBeenCalledWith('Change the measure "Salaries" (salary_total): ', { kind: 'measure', measureId: 'msr_000011' });
        await waitFor(() => expect(screen.queryByTestId('measure-detail')).toBeNull());
    });

    it('an empty group offers to make the first one by hand, next to the one AI button', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonAnswer({ model: { tables: [] }, modelVersion: 1 })));
        renderWithClient(<MeasuresView appId="app1" />);
        const empty = await screen.findByTestId('measures-empty');
        expect(within(empty).getByRole('button', { name: 'Make the first measure' })).toBeTruthy();
        expect(within(empty).getAllByRole('button', { name: 'Draft with AI' })).toHaveLength(1);
        const calendar = screen.getByTestId('calendar-row');
        expect(calendar.textContent).toMatch(/No calendar yet/);
        expect(within(calendar).getByRole('button', { name: 'Make the calendar' })).toBeTruthy();
        expect(within(calendar).getAllByRole('button', { name: 'Draft with AI' })).toHaveLength(1);
    });

    it('the Calendar group: its zone and fiscal year, a panel on the right with its form, and one AI button', async () => {
        const user = userEvent.setup();
        const askAi = vi.fn();
        vi.stubGlobal('fetch', vi.fn(async () => jsonAnswer({ model: { ...MODEL, calendar: { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 4, firstYear: 2020, lastYear: 2030 } }, modelVersion: 3 })));
        renderWithClient(
            <EditorChromeContext.Provider value={{ askAi }}>
                <MeasuresView appId="app1" />
            </EditorChromeContext.Provider>,
        );
        const row = await screen.findByTestId('calendar-row');
        // What was saved, the week start too (Monday when none was chosen).
        expect(row.textContent).toBe('Europe/AmsterdamFiscal year starts in April · week starts on Monday · 2020–2030');
        await user.click(row);
        const panel = await screen.findByTestId('calendar-panel');
        expect((within(panel).getByRole('combobox', { name: 'Week starts on' }) as HTMLSelectElement).value).toBe('monday');
        expect((within(panel).getByRole('textbox', { name: 'First year' }) as HTMLInputElement).value).toBe('2020');
        expect((within(panel).getByRole('textbox', { name: 'Last year' }) as HTMLInputElement).value).toBe('2030');
        // The two years share the panel's width in two columns that may shrink, so the second stays inside it.
        expect(within(panel).getByTestId('calendar-years').className).toContain('grid-cols-2');
        expect(within(panel).getByRole('textbox', { name: 'Last year' }).className).toContain('w-full');
        // What the fiscal year that starts in April makes of the year, before saving.
        expect(within(panel).getByTestId('calendar-preview').textContent).toContain('Quarter 1: April to June');
        expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        expect(askAi.mock.calls[0][0]).toBe('Change the app\'s calendar: ');
    });
});

describe('MeasurePicker', () => {
    it('adds a measure and splits it by a date field per month', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        const binding: MeasuresBindingDraft = { kind: 'measures', measures: ['revenue'] };
        renderWithClient(<MeasurePicker appId="app1" binding={binding} onChange={onChange} />);
        await screen.findByRole('option', { name: 'Salaries' });
        await user.selectOptions(screen.getByRole('combobox', { name: 'Add a measure' }), 'salary_total');
        expect(onChange).toHaveBeenLastCalledWith({ kind: 'measures', measures: ['revenue', 'salary_total'] });
        await user.selectOptions(screen.getByRole('combobox', { name: 'Split by' }), 'ordered_on|month');
        expect(onChange).toHaveBeenLastCalledWith({ kind: 'measures', measures: ['revenue'], by: [{ date: 'ordered_on', level: 'month' }] });
    });

    it('"Show as": a share any time; the previous period only with a calendar and a date split', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        const { rerender } = renderWithClient(<MeasurePicker appId="app1" binding={{ kind: 'measures', measures: ['revenue'] }} onChange={onChange} />);
        const show = await screen.findByRole('combobox', { name: 'Show as: Revenue' });
        expect((screen.getByRole('option', { name: 'Change in % from the previous period' }) as HTMLOptionElement).disabled).toBe(true);
        await user.selectOptions(show, 'share');
        expect(onChange).toHaveBeenLastCalledWith({ kind: 'measures', measures: [{ measure: 'revenue', share: 'total' }] });

        vi.stubGlobal('fetch', vi.fn(async () => jsonAnswer({ model: { ...MODEL, calendar: { timeZone: 'UTC' } }, modelVersion: 3 })));
        const split: MeasuresBindingDraft = { kind: 'measures', measures: [{ measure: 'revenue', share: 'total' }], by: [{ date: 'ordered_on', level: 'month' }] };
        rerender(<MeasurePicker appId="app2" binding={split} onChange={onChange} />);
        await waitFor(() => expect((screen.getByRole('option', { name: 'Change in % from the previous period' }) as HTMLOptionElement).disabled).toBe(false));
        expect((screen.getByRole('combobox', { name: 'Show as: Revenue' }) as HTMLSelectElement).value).toBe('share');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Show as: Revenue' }), 'changePct');
        expect(onChange).toHaveBeenLastCalledWith({ ...split, measures: [{ measure: 'revenue', variant: { compare: 'previousPeriod', as: 'changePct' } }] });
    });

    it('the split reads in words, a comparison says what it needs, and a measure shown already is added again shown another way', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        const { rerender } = renderWithClient(<MeasurePicker appId="app1" binding={{ kind: 'measures', measures: ['revenue'] }} onChange={onChange} />);
        await screen.findByRole('option', { name: 'Salaries' });
        expect(screen.getByRole('option', { name: 'ordered_on per month' })).toBeTruthy();
        expect(screen.getByTestId('measure-picker-compare-note').textContent).toMatch(/set the app's calendar first/);
        // Without a calendar the same measure comes again as its share.
        await user.selectOptions(screen.getByRole('combobox', { name: 'Add a measure' }), 'revenue');
        expect(onChange).toHaveBeenLastCalledWith({ kind: 'measures', measures: ['revenue', { measure: 'revenue', share: 'total' }] });

        vi.stubGlobal('fetch', vi.fn(async () => jsonAnswer({ model: { ...MODEL, calendar: { timeZone: 'UTC' } }, modelVersion: 3 })));
        const split: MeasuresBindingDraft = { kind: 'measures', measures: ['revenue'], by: [{ date: 'ordered_on', level: 'month' }] };
        rerender(<MeasurePicker appId="app2" binding={split} onChange={onChange} />);
        await waitFor(() => expect(screen.queryByTestId('measure-picker-compare-note')).toBeNull());
        // With a calendar and a split: the value beside its change in %.
        await user.selectOptions(screen.getByRole('combobox', { name: 'Add a measure' }), 'revenue');
        expect(onChange).toHaveBeenLastCalledWith({ ...split, measures: ['revenue', { measure: 'revenue', variant: { compare: 'previousPeriod', as: 'changePct' } }] });
        rerender(<MeasurePicker appId="app2" binding={{ ...split, measures: ['revenue', { measure: 'revenue', variant: { compare: 'previousPeriod', as: 'changePct' } }] }} onChange={onChange} />);
        // One entry is never shown the way the other one already is.
        const second = (await screen.findAllByRole('combobox', { name: 'Show as: Revenue' }))[1];
        expect((within(second).getByRole('option', { name: 'Value' }) as HTMLOptionElement).disabled).toBe(true);
    });

    it('a fiscal year that starts in April offers its quarters, so a split per quarter can follow it', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        vi.stubGlobal('fetch', vi.fn(async () => jsonAnswer({ model: { ...MODEL, calendar: { timeZone: 'UTC', fiscalYearStartMonth: 4 } }, modelVersion: 3 })));
        renderWithClient(<MeasurePicker appId="app3" binding={{ kind: 'measures', measures: ['revenue'] }} onChange={onChange} />);
        await user.selectOptions(await screen.findByRole('combobox', { name: 'Split by' }), await screen.findByRole('option', { name: 'ordered_on per fiscal quarter' }));
        expect(onChange).toHaveBeenLastCalledWith({ kind: 'measures', measures: ['revenue'], by: [{ date: 'ordered_on', level: 'fiscalQuarter', as: 'ordered_on_fiscal_quarter' }] });
    });

    it('an entry the builder wrote that the picker has no word for keeps its shape and has no "Show as"', async () => {
        const ytd = { measure: 'revenue', variant: { accumulate: 'ytd', compare: 'previousYear' }, as: 'ytd_py' };
        renderWithClient(<MeasurePicker appId="app1" binding={{ kind: 'measures', measures: [ytd] }} onChange={vi.fn()} />);
        await screen.findByRole('option', { name: 'Salaries' });
        expect(screen.getByRole('listitem').textContent).toBe('Revenue');
        expect(screen.queryByRole('combobox', { name: /Show as/ })).toBeNull();
    });
});
