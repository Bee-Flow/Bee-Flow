import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { stub } from '@/test/mocks';
import type { AppDefinition, AppNode } from './appDefinition';
import BehaviourTab from './BehaviourTab';

const measures = { kind: 'measures', measures: ['revenue'] };
const chart = stub<AppNode>({ id: 'cmp_chart', type: 'chart', props: { source: measures } });
const tableChart = stub<AppNode>({ id: 'cmp_chart', type: 'chart', props: { source: { kind: 'records', tableId: 'tbl_sales' } } });
const tile = stub<AppNode>({ id: 'cmp_chart', type: 'stat', props: { value: measures } });

const definitionWith = (node: AppNode) => stub<AppDefinition>({
    screens: [
        { id: 'scr_overview', name: 'Overview', sections: [{ id: 'sec_1', children: [node] }] },
        { id: 'scr_detail', name: 'Detail', sections: [] },
    ],
});

function renderTab(node: AppNode) {
    const definition = definitionWith(node);
    const onCommit = vi.fn();
    render(<BehaviourTab node={node} definition={definition} onCommit={onCommit} disabled={false} appId={null} />);
    return { onCommit, user: userEvent.setup() };
}

describe('the Behaviour tab of a report visual', () => {
    it('lets the owner pick the screen a click on a chart bar opens, by hand, next to the AI button', async () => {
        const { onCommit, user } = renderTab(chart);
        expect(screen.getByText('When a bar is clicked')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Set up with AI' })).toBeTruthy();
        const picker = screen.getByRole('combobox', { name: 'A click opens this screen' });
        // The screen the chart stands on is no choice.
        expect(screen.queryByRole('option', { name: 'Overview' })).toBeNull();
        await user.selectOptions(picker, 'scr_detail');
        const next = onCommit.mock.calls[0][0] as AppDefinition;
        expect(JSON.stringify(next)).toContain('"drillTarget":"scr_detail"');
    });

    it('offers the same choice on a tile over measures', () => {
        renderTab(tile);
        expect(screen.getByText('When the tile is clicked')).toBeTruthy();
        expect(screen.getByRole('combobox', { name: 'A click opens this screen' })).toBeTruthy();
    });

    it('calls the click of a chart a click on a bar or point, not on a row', () => {
        renderTab(tableChart);
        expect(screen.getByText('When a bar or point is clicked')).toBeTruthy();
        expect(screen.queryByText('When a row is clicked')).toBeNull();
        // A chart over table rows has no drill to another screen.
        expect(screen.queryByRole('combobox', { name: 'A click opens this screen' })).toBeNull();
    });
});
