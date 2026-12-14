import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { dashboardControls } from '@shared/appDefinition/dashboardInteractions.mjs';
import { DataProvider } from '../DataContext';
import { resolveBindingFilters } from '../resolveBinding';
import { stableStringify } from '../resolveBinding.helpers';
import { ReportControl } from './ReportFilterControls';

const field = { name: 'stage', label: 'Stage', path: 'stage', measure: 'sales' };

function Dimension() {
    const [value, set] = useState<unknown>([]);
    return <ReportControl type="dimension" field={field} id="stage" size="md" disabled={false}
        value={value} onChange={set} others={[]} />;
}

describe('report controls', () => {
    it('can select multiple labels inside a focusable preview and return to the opener with Escape', async () => {
        const user = userEvent.setup();
        const client = new QueryClient();
        const key = stableStringify({ kind: 'measureValues', measure: 'sales', path: 'stage' });
        client.setQueryData(['studio-app-data', 'sales', 'report', key], { values: ['Won', 'Open'] });
        render(<QueryClientProvider client={client}><DataProvider appId="sales">
            <main tabIndex={-1}><Dimension /></main>
        </DataProvider></QueryClientProvider>);
        const open = screen.getByRole('button', { name: 'Stage' });
        await user.click(open);
        expect(screen.getByRole('dialog')).toHaveAttribute('tabindex', '-1');
        await user.click(screen.getByText('Won'));
        await user.click(screen.getByText('Open'));
        expect(screen.getByRole('checkbox', { name: 'Won' })).toBeChecked();
        expect(screen.getByRole('checkbox', { name: 'Open' })).toBeChecked();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(open).toHaveFocus();
        expect(open).toHaveTextContent('2 selected');
    });

    it('sends the day after a timestamp range in the app calendar, with no UTC offset', () => {
        const table = { id: 'tbl_123456', fields: [{ key: 'ordered', type: 'datetime' }] };
        const { filters, props } = dashboardControls(table, { filters: ['ordered'] }, 'screen');
        const resolve = (to?: string) => resolveBindingFilters({ kind: 'records', tableId: table.id, filter: filters },
            { vars: { filters: { [props.fields[0].name]: { to } } } });
        for (const [end, day] of [['2026-03-29', '2026-03-30'], ['2026-10-25', '2026-10-26'], ['2028-02-29', '2028-03-01']]) {
            expect(resolve(end)).toMatchObject({ filter: [{ field: 'ordered', op: 'lt', value: day }] });
        }
        expect(resolve()).toEqual({ kind: 'records', tableId: table.id });
    });
});
