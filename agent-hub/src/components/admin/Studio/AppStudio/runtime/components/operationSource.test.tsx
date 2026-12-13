import { assert, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { runtimeValue } from '@/test/appRuntime';
import type { RunOpts } from '../actionRunner/core';
import { RuntimeProvider } from '../RuntimeContext';
import { collectDataBindings } from '../AppDataScope';
import AppEstimateSheet from './AppEstimateSheet';
import AppWorkQueue from './AppWorkQueue';
import AppResourcePlanner, { bookingsForDates } from './AppResourcePlanner';
import { resolveBindingFilters } from '../resolveBinding';
import { records } from './operationSource';

const item = { id: 'a', name: 'Montage', resource: 'mes', date: '2026-12-01', duration: 3, state: 'Open' };
const source = { kind: 'static' as const, value: [item] };
const runAction = vi.fn((_id: string, opts?: RunOpts) => opts?.onSettled?.(true));
const runtime = runtimeValue({ mode: 'run', runAction });
const common = { id: 'cmp_12345', onRowClick: 'act_show01', onChange: 'act_save01' };
const props = { source, titleKey: 'name' };
const planner = {
    ...common, type: 'resource_planner', onClick: 'act_add001', onCardMove: 'act_move01',
    props: { ...props, startDate: item.date, resourceIdKey: 'resource', hoursKey: 'duration',
        resources: { kind: 'static' as const, value: [{ id: 'mes', name: 'Kim' }, { id: 'w', name: 'Leo' }] } },
};

describe('operational views in the native runtime', () => {
    it('filters a paged plan to the visible dates without widening an authored OR or discarding a required project', () => {
        const required = { field: 'project', op: 'eq', value: { kind: 'formula', expr: 'vars.active' }, required: true };
        const other = { field: 'priority', op: 'eq', value: 'urgent' };
        const source = { kind: 'records' as const, tableId: 'tasks', match: 'any' as const, filter: [required, other], limit: 30 };
        const dated = bookingsForDates(source, 'planned', [item.date]);
        expect(dated).toEqual({ ...source, match: 'all', filter: [{ any: source.filter }, { field: 'planned', op: 'in', value: [item.date] }] });
        assert(dated && typeof dated === 'object');
        expect(resolveBindingFilters(dated, { vars: {} })).toBeNull();
        const full = { ...source, filter: Array(50).fill(other) };
        expect(bookingsForDates(full, 'planned', [item.date])).toBe(full);
    });
    it('omits ambiguous identifiers instead of sending an action for a different row', () => {
        const result = records([item, { ...item, name: 'New' }, null, {}, { id: 'good' }]);
        expect(result.invalid).toBe(true);
        expect([...result.rows.keys()]).toEqual(['good']);
    });
    it('uses the same viewer-scoped page reader for resources and bookings', () => {
        const read = (tableId: string) => ({ kind: 'records', tableId });
        const node = { type: 'resource_planner', props: { pagination: 'loadMore', source: read('tbl_one'), resources: read('tbl_two') } };
        const found = collectDataBindings({ screens: [{ id: 'scr_1', sections: [{ children: [node] }] }] }, 'scr_1');
        expect(found).toHaveLength(2);
        expect(found.every(binding => binding.pagedOnly)).toBe(true);
    });
    it('opens the source row and sends the previous row and proposed slot on move', async () => {
        const user = userEvent.setup();
        render(<RuntimeProvider value={runtime}><AppResourcePlanner node={planner} /></RuntimeProvider>);
        await user.click(screen.getByText('Montage'));
        expect(runAction).toHaveBeenLastCalledWith('act_show01', expect.objectContaining({ item, formValues: item }));
        await user.click(screen.getByRole('button', { name: /Move · Montage/ }));
        const editor = within(screen.getByRole('group'));
        await user.selectOptions(editor.getByRole('combobox'), 'w');
        await user.click(editor.getByRole('button', { name: 'Move' }));
        expect(runAction).toHaveBeenLastCalledWith('act_move01', expect.objectContaining({
            item, formValues: { item, resourceId: 'w', date: item.date, value: 'w' },
        }));
        await user.click(screen.getByRole('button', { name: /New booking · Leo · 2026-12-01/ }));
        expect(runAction).toHaveBeenLastCalledWith('act_add001', expect.objectContaining({ formValues: { date: item.date, resourceId: 'w' } }));
    });
    it('preserves a masked hourly rate and offers no inline edit', () => {
        const cfg = { ...props, quantityKey: 'duration', unitCostKey: 'duration', hoursPerUnitKey: 'duration', hourlyRateKey: 'cost' };
        render(<RuntimeProvider value={runtime}><AppEstimateSheet node={{ ...common, type: 'estimate_sheet', props: cfg }} /></RuntimeProvider>);
        expect(screen.getByText(/unavailable/)).toBeVisible();
        expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
    });
    it('sends the configured completion value and honours editor mode', async () => {
        const user = userEvent.setup();
        const queue = { ...common, type: 'work_queue', props: { ...props, doneValue: 'Klaar', statusKey: 'state' } };
        const view = render(<RuntimeProvider value={runtime}><AppWorkQueue node={queue} /></RuntimeProvider>);
        await user.click(screen.getByRole('button', { name: 'Complete · Montage' }));
        expect(runAction).toHaveBeenLastCalledWith('act_save01', expect.objectContaining({ formValues: { item, value: 'Klaar' } }));
        view.rerender(<RuntimeProvider value={runtimeValue({ mode: 'edit' })}><AppWorkQueue node={queue} /></RuntimeProvider>);
        expect(screen.queryByRole('button', { name: /Complete ·/ })).toBeNull();
    });
});
