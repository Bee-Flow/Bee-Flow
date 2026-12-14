import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FlowSummaryChip from './FlowSummaryChip';

const definition = {
    trigger: { id: 'start', kind: 'manual', label: 'New expense' },
    steps: [
        { id: 'log', type: 'notification', label: 'Notify finance' },
        { id: 'check', type: 'condition', label: 'Approved?' },
        { id: 'read', type: 'integration_action', label: 'Overzicht café', action: 'nextcloud_list_files', inputs: { path: '/private' } },
    ],
};

function setup() {
    const onFocusStep = vi.fn();
    const finder = {
        onFocusStep, stepNumberById: new Map([['start', 1], ['read', 2], ['check', 3], ['log', 4]]),
        runByStep: new Map([['log', { status: 'failed' }], ['read', { status: 'success', output: { hidden: 'my-data' } }]]),
        issuesByStep: new Map([['check', { errors: [], warnings: [{ path: 'steps[check].expr', message: 'Rule missing' }] }]]),
    };
    render(<><input aria-label="Name" /><FlowSummaryChip definition={definition} finder={finder} /></>);
    return { user: userEvent.setup(), onFocusStep };
}

describe('Find a step', () => {
    afterEach(cleanup);

    it('opens in execution order and jumps straight to the keyboard selection', async () => {
        const { user, onFocusStep } = setup();
        await user.keyboard('{Control>}f{/Control}');
        const search = screen.getByRole('combobox');
        expect(document.activeElement).toBe(search);
        const options = screen.getAllByRole('option');
        expect(options[1]).toHaveTextContent('Overzicht café');
        await user.keyboard('{ArrowUp}');
        expect(search).toHaveAttribute('aria-activedescendant', options[3].id);
        await user.keyboard('{Enter}');
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(onFocusStep).toHaveBeenCalledExactlyOnceWith('log');
    });

    it('finds an app, a normalized name, an id and a step number without indexing data', async () => {
        const { user } = setup();
        await user.click(screen.getByRole('button', { name: /Find a step/ }));
        const search = screen.getByRole('combobox');
        for (const word of ['Nextcloud', 'cafe', 'read', '#2', '2']) {
            await user.clear(search);
            await user.type(search, word);
            expect(screen.getByRole('option')).toHaveTextContent('Overzicht café');
        }
        for (const word of ['my-data', 'private']) {
            await user.clear(search);
            await user.type(search, word);
            expect(screen.queryByRole('option')).toBeNull();
        }
    });

    it('filters both validation and run issues and restores focus on Escape', async () => {
        const { user, onFocusStep } = setup();
        const button = screen.getByRole('button', { name: /Find a step/ });
        await user.click(button);
        await user.click(screen.getByRole('button', { name: /Needs attention/ }));
        const list = within(screen.getByRole('listbox'));
        expect(list.getAllByRole('option')).toHaveLength(2);
        expect(list.getByText('Rule missing')).toBeVisible();
        expect(list.getByText('Notify finance')).toBeVisible();
        await user.keyboard('{Escape}');
        expect(document.activeElement).toBe(button);
        expect(onFocusStep).not.toHaveBeenCalled();
    });

    it('leaves text fields alone and closes when focus leaves the search', async () => {
        const { user } = setup();
        const name = screen.getByRole('textbox');
        await user.click(name);
        await user.keyboard('{Control>}f{/Control}');
        expect(screen.queryByRole('listbox')).toBeNull();
        await user.click(screen.getByRole('button', { name: /Find a step/ }));
        await user.click(name);
        expect(screen.queryByRole('listbox')).toBeNull();
    });
});
