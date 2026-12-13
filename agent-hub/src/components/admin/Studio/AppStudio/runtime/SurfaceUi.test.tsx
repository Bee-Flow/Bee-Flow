import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { type ComponentProps, useState } from 'react';
import { stub } from '@/test/mocks';
import { buildScope, DEFAULT_RUNTIME, RuntimeProvider } from './RuntimeContext';
import SurfaceUi from './SurfaceUi';
import { UiStore, useUiScope, useUiStore } from './uiState';
import { registerNodeOwners, reportBinding } from './reportOwners';
import { openScreenWithFilters } from './reportNavigation';
import { closeAppModal, openAppModal } from './components/AppModal';
import AppFilterBar from './components/AppFilterBar';
import ReportChartTitle, { drillPlot } from './components/ReportChartTitle';
import useChartReport from './components/useChartReport';

const source = { kind: 'measures', measures: ['sales'], by: [{ field: 'stage', as: 'category' }] };
const drill = [{ path: 'stage' }, { date: 'closed', level: 'month' }];
const chart = { id: 'chart', props: { source, drill, drillTarget: 'detail' } };
const filter = stub<ComponentProps<typeof AppFilterBar>['node']>({
    id: 'bar', type: 'filter_bar', props: {
        target: 'screen', fields: [{ type: 'select', label: 'Region', name: 'region', path: 'region', options: [{ value: 'South' }] }],
    },
});
registerNodeOwners(chart);

function Report() {
    const report = useChartReport({ node: chart, source, label: String });
    const details = useUiScope(true)?.drill.chart?.length;
    return (
        <>
            <AppFilterBar node={filter} />
            {report.header}
            <ReportChartTitle title="Sales" fitted rows={(details ? ['2026-03', '2026-04'] : ['Won', 'Open']).map((category) => ({ category }))}
                series={[{ key: 'sales' }]} xKey="category" label={String} onPoint={report.onPoint} />
            {report.overlay}
        </>
    );
}

function Visit({ name, record }: { name: string; record: (ui: UiStore) => void }) {
    const store = useUiStore();
    const [instance] = useState(store);
    const ui = useUiScope(true);
    record(instance);
    const scope = buildScope({ screen: { id: 'sales' }, ui });
    return (
        <section aria-label={name}>
            <RuntimeProvider value={{ ...DEFAULT_RUNTIME, scope, mode: 'run', navigate: vi.fn() }}>
                <Report />
            </RuntimeProvider>
        </section>
    );
}

describe('one runtime per visit', () => {
    it('preserves the path behind a chart point, with no state shared by a second visit to the same app', async () => {
        const user = userEvent.setup();
        const stores = new Map<string, UiStore>();
        const views = ['owner', 'viewer'].map((name) =>
            <SurfaceUi key={name}><Visit name={name} record={(store) => stores.set(name, store)} /></SurfaceUi>);
        render(<>{views}</>);
        const first = stores.get('owner')!;
        const second = stores.get('viewer')!;
        expect(first.sessionId).not.toBe(second.sessionId);
        const owner = within(screen.getByRole('region', { name: 'owner' }));
        const viewer = within(screen.getByRole('region', { name: 'viewer' }));
        const choice = owner.getByRole('combobox', { name: 'Explore a value in Sales' });
        await user.selectOptions(owner.getByLabelText('Region'), 'South');
        await user.selectOptions(choice, 'Won');
        const byMonth = owner.getByRole('menuitem', { name: /Drill down/i });
        await user.keyboard('{End}{ArrowUp}');
        expect(byMonth).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(first.getUiSnapshot().drill.chart).toEqual(['Won']);
        await user.selectOptions(choice, '2026-03');
        await user.click(owner.getByRole('menuitem', { name: /Filter the other visuals/i }));
        const state = first.getUiSnapshot();
        const filters = state.filters.sales['xf:chart'];
        expect(filters.context).toMatchObject([
            { path: 'stage', value: 'Won' }, { date: 'closed', level: 'month', value: '2026-03' },
        ]);
        expect(reportBinding({ kind: 'measures', context: [] }, { screen: { id: 'sales' }, ui: state }).context).toHaveLength(3);
        expect(viewer.getByLabelText('Region')).toHaveValue('');
        expect(viewer.queryByText('Clear filters')).toBeNull();
        expect(second.getUiSnapshot().filters).toEqual({});
        await user.selectOptions(choice, '2026-04');
        await user.click(owner.getByRole('menuitem', { name: /linked screen/i }));
        expect(first.getUiSnapshot().filters.detail['dt:chart'].context).toMatchObject([{ value: 'Won' }, { value: '2026-04' }]);
        await user.click(owner.getByText('Clear filters'));
        expect(first.getUiSnapshot().filters.sales).toEqual({});
        expect(first.getUiSnapshot().drill).toEqual({});
        expect(first.getUiSnapshot().filters.detail['bar:region'].value).toBe('South');
        expect(owner.getByRole('option', { name: 'Won' })).toBeInTheDocument();
    });

    it('routes deferred modal events and form channels only to the initiating visit', () => {
        const one = new UiStore('a');
        const two = new UiStore('b');
        const a = vi.fn();
        const b = vi.fn();
        expect(one.channel('contact')).not.toBe(two.channel('contact'));
        openAppModal('contact', one);
        two.registerUiSetter('open', 'contact', b);
        one.registerUiSetter('open', 'contact', a);
        expect(a).toHaveBeenLastCalledWith(true);
        closeAppModal('contact', one);
        expect(a).toHaveBeenLastCalledWith(false);
        expect(b).not.toHaveBeenCalled();
        one.setReportFilter('one', { name: 'Type', key: 'bar:type', value: 1, source: 'filter', context: [] });
        openScreenWithFilters({ from: 'one', target: 'detail', navigate: vi.fn(), ui: one });
        expect(two.getUiSnapshot().filters).toEqual({});
    });

    it('uses the right axis for each level, even for mixed text and numeric category names', () => {
        const first = { chartType: 'bar', orientation: 'horizontal', drill };
        const scope = { ui: { drill: { chart: ['North'] } } };
        expect(drillPlot(first, scope, 'chart')).toMatchObject({ chartType: 'area', xType: 'time', orientation: 'vertical' });
        const second = { chartType: 'line', xType: 'time', drill: [...drill].reverse() };
        expect(drillPlot(second, scope, 'chart')).toMatchObject({ chartType: 'bar', xType: 'category' });
        expect(drillPlot(second, scope, 'other')).toBe(second);
    });
});
