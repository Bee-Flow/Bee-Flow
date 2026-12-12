import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonAnswer } from '@/test/http';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import ChartInspector from '../inspector/panels/ChartInspector';
import { findNode } from '../state/definitionOps';
import type { AppDefinition, AppNode } from '../inspector/appDefinition';

// A measure put on a chart through the inspector: nothing is saved before a measure is picked, the
// chart's axis and series follow the measure by themselves, and both are picked from the columns
// the numbers really have, by their names. The chart used to keep its old field names and stay empty.

const MODEL = {
    tables: [{ id: 'tbl_deals1', key: 'deals', name: 'Deals', fields: [{ key: 'amount', name: 'Amount', type: 'number' }, { key: 'closed_on', name: 'Closed', type: 'date' }] }],
    measures: [{ id: 'msr_000001', key: 'won', name: 'Won revenue', table: 'tbl_deals1', agg: { fn: 'sum', field: 'amount' }, dateField: 'closed_on' }],
    calendar: { timeZone: 'Europe/Amsterdam' },
};

const CHART = { id: 'n_chart', type: 'chart', props: { chartType: 'bar', xKey: 'month', series: [{ key: 'revenue', label: 'Revenue' }, { key: 'deals', label: 'Deals' }] } };

function definitionWith(node: unknown): AppDefinition {
    return { screens: [{ id: 'scr_1', name: 'One', sections: [{ id: 'sec_1', children: [node] }] }], actions: {} } as unknown as AppDefinition;
}

/** The chart's inspector as the editor holds it: every commit is the next definition. */
function Harness({ onCommit }: { onCommit: (d: AppDefinition) => void }) {
    const [definition, setDefinition] = useState(() => definitionWith(CHART));
    const node = (findNode(definition, 'n_chart') as { node: AppNode }).node;
    return (
        <EditorChromeContext.Provider value={{ appId: 'app1' }}>
            <ChartInspector node={node} definition={definition} onCommit={(next) => { onCommit(next); setDefinition(next); }} />
        </EditorChromeContext.Provider>
    );
}

const chartProps = (d: AppDefinition | undefined) => (d ? (findNode(d, 'n_chart') as { node: AppNode }).node.props as Record<string, unknown> : null);

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => jsonAnswer({ model: MODEL, modelVersion: 3 }))); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('a measure on a chart, by hand', () => {
    it('saves nothing until a measure is picked; then the axis and series follow it, picked from named columns', async () => {
        const user = userEvent.setup();
        const onCommit = vi.fn();
        renderWithClient(<Harness onCommit={onCommit} />);
        await user.click(await screen.findByText('Measures'));
        // Measures with none picked is no binding the app can save.
        expect(onCommit).not.toHaveBeenCalled();
        await user.selectOptions(await screen.findByRole('combobox', { name: 'Add a measure' }), 'won');
        await waitFor(() => expect(chartProps(onCommit.mock.calls.at(-1)?.[0])).toMatchObject({ source: { kind: 'measures', measures: ['won'] }, series: [{ key: 'won', label: 'Won revenue' }] }));

        await user.selectOptions(screen.getByRole('combobox', { name: 'Split by' }), 'closed_on|month');
        await waitFor(() => expect(chartProps(onCommit.mock.calls.at(-1)?.[0])?.xKey).toBe('closed_on_month'));
        // The axis is a list of the columns there are, by their names.
        const axis = screen.getByRole('combobox', { name: 'X-axis field' }) as HTMLSelectElement;
        expect(axis.value).toBe('closed_on_month');
        expect(within(axis).getByRole('option', { name: 'Closed per month' })).toBeTruthy();

        // Shown as the change in %: the series follows the new column.
        await user.selectOptions(screen.getByRole('combobox', { name: 'Show as: Won revenue' }), 'changePct');
        await waitFor(() => expect((chartProps(onCommit.mock.calls.at(-1)?.[0])?.series as Array<{ key: string }>)[0].key).toBe('won_pp_change_pct'));
    });
});
