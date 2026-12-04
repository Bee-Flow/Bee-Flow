import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCurrentUser } from '@/utils/scopedStorage';
import { screenApp } from '@/test/appScreenRender';
import { EditorChromeContext } from '../../editor/EditorChromeContext';
import { setAdvancedMode } from '../../editor/advancedMode';
import { findNode } from '../../state/definitionOps';
import type { AppNode } from '../appDefinition';
import CustomBlockInspector from './CustomBlockInspector';
import './ReactBlockPanel';
import { getInspectorForType } from '../registry';

const ACTIONS = { act_done: { kind: 'toast', message: 'Done' } };

function renderReact(block: Record<string, unknown>) {
    const definition = screenApp([{ id: 'cmp_rb', type: 'react_block', visible: true, style: { span: 12 }, props: { block } }], ACTIONS);
    const node = findNode(definition, 'cmp_rb').node as AppNode;
    const Panel = getInspectorForType('react_block') as NonNullable<ReturnType<typeof getInspectorForType>>;
    const askAi = vi.fn();
    render(<EditorChromeContext.Provider value={{ askAi }}><Panel node={node} definition={definition} onCommit={vi.fn()} /></EditorChromeContext.Provider>);
    return { askAi, user: userEvent.setup() };
}

afterEach(() => { setAdvancedMode(false); setCurrentUser(null); });

describe('react_block panel without code', () => {
    const block = {
        source: 'export default function B() { return null; }',
        compiled: 'x',
        inputs: { orders: { kind: 'records', tableId: 'tbl_o' }, me: { kind: 'formula', expr: 'currentUser.id' }, total: { kind: 'formula', expr: 'a + b' } },
        events: { done: 'act_done', idle: null },
    };

    it('says it is drawn by the AI, what it shows and what its events do', () => {
        renderReact(block);
        expect(screen.getByText('Custom design, drawn by the AI')).toBeTruthy();
        expect(screen.getByText('It is ready to use.')).toBeTruthy();
        expect(screen.getByText('orders: Data from a table')).toBeTruthy();
        expect(screen.getByText('me: The signed-in user')).toBeTruthy();
        expect(screen.getByText('total: A calculated value')).toBeTruthy();
        expect(screen.getByText('When “done” happens')).toBeTruthy();
        expect(screen.getByText('Shows the message “Done”.')).toBeTruthy();
        expect(screen.getByText('Nothing happens yet')).toBeTruthy();
    });

    it('keeps the code under an Advanced disclosure that is closed unless Advanced mode is on', () => {
        renderReact(block);
        expect((screen.getByTestId('block-advanced') as HTMLDetailsElement).open).toBe(false);
    });

    it('opens the disclosure when Advanced mode is on', () => {
        setCurrentUser('u1');
        setAdvancedMode(true);
        renderReact(block);
        expect((screen.getByTestId('block-advanced') as HTMLDetailsElement).open).toBe(true);
        expect(screen.getByText(/export default function B/)).toBeTruthy();
    });

    it('drafts a change request for the whole design', async () => {
        const { askAi, user } = renderReact(block);
        await user.click(screen.getAllByRole('button', { name: 'Change with AI' }).at(-1) as HTMLElement);
        expect(askAi).toHaveBeenCalledWith('Change this custom design (id cmp_rb). I want it to ', undefined);
    });

    it('keeps a compile error in plain words with Advanced off, and Fix with AI sends it', async () => {
        const { askAi, user } = renderReact({ source: 'bad', compiled: '', compileError: 'Unexpected token (3:4)\n  at line 3' });
        expect(screen.getByRole('alert').textContent).toMatch(/does not work yet.*Unexpected token \(3:4\)/);
        await user.click(screen.getByRole('button', { name: 'Fix with AI' }));
        expect(askAi.mock.calls[0][0]).toMatch(/^Fix this custom design \(id cmp_rb\); it does not work yet: Unexpected token/);
    });
});

describe('custom_block panel', () => {
    it('shows the plain summary first and the editors in the disclosure', () => {
        const definition = screenApp([{ id: 'cmp_cb', type: 'custom_block', visible: true, style: { span: 12 }, props: { block: { template: '<p>a</p>', inputs: { who: { kind: 'static', value: 'Ada' } } } } }], ACTIONS);
        render(<CustomBlockInspector node={findNode(definition, 'cmp_cb').node as AppNode} definition={definition} onCommit={vi.fn()} />);
        expect(screen.getByText('Custom design, drawn by the AI')).toBeTruthy();
        expect(screen.getByText('who: A fixed value')).toBeTruthy();
        expect((screen.getByTestId('block-advanced') as HTMLDetailsElement).open).toBe(false);
    });
});
