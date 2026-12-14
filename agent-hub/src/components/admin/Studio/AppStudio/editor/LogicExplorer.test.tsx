import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BuildRightsContext } from '../collab/buildRights';
import { EditorChromeContext } from './EditorChromeContext';
import LogicExplorer from './LogicExplorer';
import logicRows from './logicRows';
import { actionEffects } from './logicImpact';
import type { AppDefinition } from '../inspector/appDefinition';

const definition: AppDefinition = {
    screens: [{
        id: 'scr_work', name: 'Orders', sections: [{ children: [
            { id: 'nd_work', type: 'button', props: { label: 'Price order' }, onClick: 'act_price' },
            { id: 'nd_second', type: 'button', props: { label: 'Reprice' }, onClick: 'act_price' },
            { id: 'nd_empty', type: 'button', props: { label: 'Save' } },
        ] }],
    }],
    actions: {
        act_price: { kind: 'sequence', runOn: 'server', steps: [
            { kind: 'code', purpose: 'Compute service hours', code: 'function main(){return 12}', resultVar: 'hours' },
            { kind: 'call_action', actionId: 'act_post' },
        ] },
        act_post: { kind: 'sequence', steps: [
            { kind: 'condition', then: [{ kind: 'update_record', tableId: 'tbl_ledger' }],
                else: [{ kind: 'confirm' }, { kind: 'ai_generate' }], onError: { steps: [{ kind: 'send_email' }] } },
        ] },
        act_done: { kind: 'toast', message: 'Confirmed' },
    },
};

function mount(disabled = false, app = definition, builder = false) {
    const client = new QueryClient();
    client.setQueryData(['studio-app-tables', 'app_1'], [{ id: 'tbl_ledger', key: 'ledger', name: 'Invoices' }]);
    const askAi = vi.fn();
    const commit = vi.fn();
    function Tab() {
        const [selected, select] = useState('');
        return (
            <LogicExplorer appId="app_1" definition={app} rows={logicRows(app)} titleFor={() => null}
                noticesByRow={new Map()} statusOf={() => ({ state: 'none' })} automations={[]} selected={selected}
                select={select} commit={disabled ? undefined : commit} />
        );
    }
    render(
        <QueryClientProvider client={client}>
            <BuildRightsContext.Provider value={{ buildRole: builder ? 'builder' : 'owner' }}>
                <EditorChromeContext.Provider value={{ askAi }}><Tab /></EditorChromeContext.Provider>
            </BuildRightsContext.Provider>
        </QueryClientProvider>,
    );
    return { askAi, commit, user: userEvent.setup() };
}

describe('Action explorer', () => {
    it('shows data and AI effects transitively, even on failure, and ignores inert values', () => {
        const result = actionEffects('act_price', definition);
        expect(result.effects).toEqual(new Set(['calculate', 'write', 'review', 'ai', 'communication']));
        expect(result.tables).toEqual(new Set(['tbl_ledger']));
        const intake = actionEffects('intake', { actions: {
            intake: { kind: 'ai_extract', writeTo: { tableId: 'tbl_rows' }, data: { kind: 'static', value: { tableId: 'fake' } } },
        } });
        expect(intake.tables).toEqual(new Set(['tbl_rows']));
        expect(intake.effects).toEqual(new Set(['ai', 'write']));
    });

    it('searches by exposed table name, label and purpose, and opens an action with source hidden by default', async () => {
        const { user, askAi, commit } = mount();
        const search = screen.getByRole('textbox', { name: /Find a screen/ });
        await user.type(search, 'service invoices');
        await user.click(screen.getByRole('button', { name: /^AI 2$/ }));
        expect(screen.queryByText('Save')).toBeNull();
        await user.click(within(screen.getByText('Reprice').closest('tr')!).getByRole('button'));
        const dialog = within(screen.getByRole('dialog'));
        expect(dialog.getAllByText('Compute service hours')[0]).toBeVisible();
        expect(dialog.getByText('Changes affect 2 places')).toBeVisible();
        expect(dialog.queryByText(/function main/)).toBeNull();
        expect(askAi).not.toHaveBeenCalled();
        await user.click(dialog.getByRole('button', { name: 'Explain with AI' }));
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining('Do not edit'), { actionId: 'act_price', nodeId: 'nd_second', event: 'onClick' });
        expect(commit).not.toHaveBeenCalled();
    });

    it('links an existing action to an empty event only on explicit confirmation', async () => {
        const { user, commit } = mount();
        await user.click(screen.getByRole('button', { name: 'No action yet' }));
        const picker = screen.getByRole('combobox', { name: /Use an existing/ });
        await user.selectOptions(picker, within(picker).getByRole('option', { name: /Confirmed/ }));
        expect(commit).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Link' }));
        const next = commit.mock.calls[0][0] as AppDefinition;
        expect(logicRows(next).find(row => row.nodeId === 'nd_empty')?.actionId).toBe('act_done');
        expect(next.actions).toBe(definition.actions);
    });

    it('resets filters, and shows no edit affordance on a locked draft', async () => {
        const { user, commit } = mount(true);
        await user.type(screen.getByRole('textbox'), 'nothing-matches');
        await user.click(screen.getByText('Clear filters'));
        await user.click(screen.getByRole('button', { name: /Confirmed/ }));
        expect(screen.queryByRole('button', { name: 'Link' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Change with AI' })).toBeNull();
        expect(commit).not.toHaveBeenCalled();
    });
});

const custom: AppDefinition = {
    screens: [{ id: 'scr_stock', name: 'Stock', sections: [{ children: [
        { id: 'nd_items', type: 'code_component', props: { component: 'Items', events: { open: 'act_open' } } },
    ] }] }],
    codeComponents: { Items: { events: { open: {}, onClick: { label: 'Add stock' }, advice: { returns: true } } } },
    actions: {
        act_open: { kind: 'toast', message: 'Opened' },
        act_done: definition.actions!.act_done,
        act_calculate: { kind: 'sequence', resultShape: { type: 'string' }, steps: [{ kind: 'return', value: {kind: 'static', value: 'Buy 10'} }] },
    },
};

describe('Declared events in a custom screen', () => {
    it('can link a missing action and keep the other instance events, even when the name matches a native event', async () => {
        const { user, commit } = mount(false, custom);
        await user.click(within(screen.getByText('On “Add stock”').closest('tr')!).getByRole('button'));
        const picker = screen.getByRole('combobox', { name: /Use an existing/ });
        await user.selectOptions(picker, within(picker).getByRole('option', { name: /Confirmed/ }));
        expect(commit).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Link' }));
        const next = commit.mock.calls[0][0] as AppDefinition;
        const node = next.screens![0].sections![0].children![0];
        expect(node.props?.events).toEqual({ open: 'act_open', onClick: 'act_done' });
        expect(node).not.toHaveProperty('onClick');
        expect(logicRows(next).filter(row => row.event === 'onClick')).toHaveLength(1);
    });

    it('disables actions that cannot pass data back to the component', async () => {
        const { user, commit } = mount(false, custom);
        await user.click(within(screen.getByText('On “advice”').closest('tr')!).getByRole('button'));
        const dialog = within(screen.getByRole('dialog'));
        expect(dialog.getByText(/needs an action with a declared result/)).toBeVisible();
        expect(dialog.getByRole('option', { name: /Confirmed/ })).toBeDisabled();
        const picker = dialog.getByRole('combobox', { name: /Use an existing/ });
        await user.selectOptions(picker, dialog.getAllByRole('option').find(o => o.getAttribute('value') && !o.hasAttribute('disabled'))!);
        await user.click(dialog.getByRole('button', { name: 'Link' }));
        expect(logicRows(commit.mock.calls[0][0]).find(row => row.event === 'advice')?.actionId).toBe('act_calculate');
    });

    it('shows the gap without offering a code change to a builder without code rights', async () => {
        const { user } = mount(false, custom, true);
        await user.click(within(screen.getByText('On “Add stock”').closest('tr')!).getByRole('button'));
        expect(screen.queryByRole('button', { name: 'Link' })).toBeNull();
    });
});
