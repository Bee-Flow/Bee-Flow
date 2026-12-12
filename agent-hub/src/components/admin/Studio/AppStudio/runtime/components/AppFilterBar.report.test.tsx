import { render, fireEvent } from '@testing-library/react';
import { withRuntime as inRuntime } from './runtimeRender.testkit';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AppFilterBar from './AppFilterBar';
import MeasureAsOf from './MeasureAsOf';
import { getUiSnapshot, resetUiStateForTests, setReportFilter } from '../uiState';
import type { ComponentProps } from 'react';
import { stub } from '@/test/mocks';

/** The filter bar of a screen that works as a report (spec: filter_bar, target "screen"), in the run view of the screen "scr_sales". */
const withRuntime = (ui: Parameters<typeof inRuntime>[0], overrides = {}) => inRuntime(ui, { mode: 'run', ...overrides }, { screen: { id: 'scr_sales' } });

const FIELDS = [
    { name: 'status', label: 'Status', type: 'select', path: 'status', options: [{ value: 'open', label: 'Open' }, { value: 'paid', label: 'Paid' }] },
    { name: 'period', label: 'Period', type: 'relativeDate', path: 'ordered_on' },
    { name: 'search', label: 'Search', type: 'search' },
];
const node = (target: string | undefined) => stub<ComponentProps<typeof AppFilterBar>['node']>({ id: 'cmp_bar', type: 'filter_bar', visible: true, props: { fields: FIELDS, ...(target ? { target } : {}) }, style: { span: 12 } });

describe('the filter bar of a screen', () => {
    beforeEach(() => { resetUiStateForTests(); });

    it('a control that names a field becomes a filter of the screen, and vars.filters is written as before', () => {
        const setVar = vi.fn();
        const { getByLabelText } = withRuntime(<AppFilterBar node={node('screen')} />, { setVar });
        fireEvent.change(getByLabelText('Status'), { target: { value: 'paid' } });
        expect(getUiSnapshot().filters.scr_sales['bar:status']).toMatchObject({ name: 'Status', value: 'paid', context: [{ name: 'Status', path: 'status', op: 'eq', value: 'paid' }] });
        expect(setVar).toHaveBeenLastCalledWith('filters', { status: 'paid' });
        fireEvent.change(getByLabelText('Period'), { target: { value: 'last30Days' } });
        expect(getUiSnapshot().filters.scr_sales['bar:period'].context).toEqual([{ name: 'Period', path: 'ordered_on', relative: 'last30Days' }]);
    });

    it('emptying a control takes its filter off the screen; "Clear filters" takes them all', () => {
        const { getByLabelText, getByRole } = withRuntime(<AppFilterBar node={node('screen')} />);
        fireEvent.change(getByLabelText('Status'), { target: { value: 'paid' } });
        fireEvent.change(getByLabelText('Status'), { target: { value: '' } });
        expect(getUiSnapshot().filters.scr_sales).toEqual({});
        fireEvent.change(getByLabelText('Status'), { target: { value: 'open' } });
        fireEvent.change(getByLabelText('Period'), { target: { value: 'today' } });
        fireEvent.click(getByRole('button', { name: 'Clear filters' }));
        expect(getUiSnapshot().filters.scr_sales).toEqual({});
        expect((getByLabelText('Status') as HTMLSelectElement).value).toBe('');
    });

    it('a bar that writes variables only (the default) never touches the filters of the screen', () => {
        const { getByLabelText } = withRuntime(<AppFilterBar node={node(undefined)} />);
        fireEvent.change(getByLabelText('Status'), { target: { value: 'paid' } });
        expect(getUiSnapshot().filters).toEqual({});
    });

    it('a screen opened by a drill-through shows the filters it was handed in its own bar', () => {
        setReportFilter('scr_sales', { key: 'bar:status', name: 'Status', source: 'cmp_other_bar', value: 'paid', context: [{ name: 'Status', path: 'status', op: 'eq', value: 'paid' }] });
        const { getByLabelText } = withRuntime(<AppFilterBar node={node('screen')} />);
        expect((getByLabelText('Status') as HTMLSelectElement).value).toBe('paid');
    });

    it('in the editor the controls are inert and set nothing', () => {
        const { getByLabelText } = withRuntime(<AppFilterBar node={node('screen')} />, { mode: 'edit' });
        expect((getByLabelText('Status') as HTMLSelectElement).disabled).toBe(true);
        expect(getUiSnapshot().filters).toEqual({});
    });
});

describe('the quiet line under a number', () => {
    it('says what the numbers are filtered by and which filters they could not follow, in one line with the time', () => {
        const { container } = render(<MeasureAsOf asOf="2026-12-10T09:30:00.000Z" skipped={['Region']} filteredBy={['Month: March 2026']} />);
        const text = container.textContent ?? '';
        expect(text).toMatch(/Filtered by Month: March 2026/);
        expect(text).toMatch(/Not filtered by Region/);
        expect(container.querySelector('[data-app-context-skipped="Region"]')).not.toBeNull();
    });

    it('says nothing without an answer, a skipped filter or an applied one', () => {
        expect(render(<MeasureAsOf />).container.textContent).toBe('');
    });
});
