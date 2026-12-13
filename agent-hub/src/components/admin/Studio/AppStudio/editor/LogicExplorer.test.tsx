import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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

function mount(disabled = false) {
    const client = new QueryClient();
    client.setQueryData(['studio-app-tables', 'app_1'], [{ id: 'tbl_ledger', key: 'ledger', name: 'Invoices' }]);
    const askAi = vi.fn();
    const commit = vi.fn();
    function Tab() {
        const [selected, select] = useState('');
        return (
            <LogicExplorer appId="app_1" definition={definition} rows={logicRows(definition)} titleFor={() => null}
                noticesByRow={new Map()} statusOf={() => ({ state: 'none' })} automations={[]} selected={selected}
                select={select} commit={disabled ? undefined : commit} />
        );
    }
    render(
        <QueryClientProvider client={client}>
            <EditorChromeContext.Provider value={{ askAi }}><Tab /></EditorChromeContext.Provider>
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
