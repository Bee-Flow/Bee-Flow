import { SortableContext } from '@dnd-kit/sortable';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppAssistantWelcome from '../chat/AppAssistantWelcome';
import AppBuilderActivity from '../chat/AppBuilderActivity';
import { codeApp, inCodeEditor } from '../code/codeEditor.testkit';
import { BuildRightsContext } from '../collab/buildRights';
import { collectNodes } from '../flow/nodeRefOptions';
import type { AppDefinition } from '../inspector/appDefinition';
import InspectorPanel from '../inspector/InspectorPanel';
import { DEFAULT_RUNTIME, RuntimeProvider } from '../runtime/RuntimeContext';
import { useAppEditor } from '../state/AppEditorContext';
import { findNode } from '../state/definitionOps';
import { setAdvancedMode } from './advancedMode';
import CodePaletteGroup from './CodePaletteGroup';
import { nodeLabel } from './dryRunIssues';
import EditorNodeWrapper from './EditorNodeWrapper';
import logicRows from './logicRows';
import ScreenLayoutTools from './ScreenLayoutTools';
import { visualComponentName } from './visualIdentity';

const id = 'cmp_progress';
const component = 'Part0123456789ab';
const title = 'Progress overview';
const node = { id, type: 'code_component', props: { component, events: { reset: 'act_reset' }, values: { title: { kind: 'static', value: 'Ready' } } } };
const visual = {
    visual: true, label: title, props: { title: { type: 'string' } },
    events: { start: { label: 'Start work' }, reset: { label: 'Reset' }, check: { label: 'Check', returns: true } },
    targets: { more: { label: 'More details' } }, vars: { status: { label: 'Current state' } },
};
function app(extra = {}) {
    return codeApp({
        screens: [{ id: 'scr_main', name: 'Main', sections: [{ id: 'sec_main', children: [node] }] }],
        homeScreenId: 'scr_main', codeComponents: { [component]: visual },
        actions: { act_reset: { kind: 'toast', message: 'Reset done' }, act_ok: { kind: 'sequence', steps: [], resultShape: { ok: 'boolean' } } },
        variables: [{ name: 'progress' }], ...extra,
    });
}

function Selection({ onCommit }: { onCommit: (next: AppDefinition) => void }) {
    const { dispatch, definition, selectedNodeId } = useAppEditor();
    useEffect(() => { dispatch({ type: 'select_node', nodeId: id }); }, [dispatch]);
    const commit = (next: AppDefinition) => {
        onCommit(next);
        dispatch({ type: 'set_definition', definition: next });
    };
    return (
        <>
            <AppAssistantWelcome definition={definition} selectedNodeId={selectedNodeId} />
            <InspectorPanel onCommit={commit} />
        </>
    );
}

afterEach(() => setAdvancedMode(false));

describe('Reusable components use the same controls as the rest of the app', () => {
    it('uses the given name on the canvas, assistant, inspector and screen tools', async () => {
        const askAi = vi.fn();
        const user = userEvent.setup();
        const { container } = render(inCodeEditor(
            <>
                <Selection onCommit={vi.fn()} />
                <ScreenLayoutTools onCommit={vi.fn()} />
                <RuntimeProvider value={{ ...DEFAULT_RUNTIME, mode: 'edit', selectedNodeId: id }}>
                    <SortableContext items={[id]}><EditorNodeWrapper node={node} /></SortableContext>
                </RuntimeProvider>
                <AppBuilderActivity toolCalls={[{ name: 'app_code_component' }, { name: 'app_code_edit' },
                    { name: 'app_add_components', added: [{ id, type: node.type, label: component }] }]} />
            </>, app(), { hasAssistant: true, askAi },
        ));
        expect(screen.getByRole('heading', { name: title })).toBeVisible();
        expect(container.querySelector('[data-node-kicker]')).toHaveTextContent(title);
        expect(container).toHaveTextContent("You have 'Progress overview' selected.");
        expect(within(screen.getByTestId('builder-activity')).getByText(title)).toBeVisible();
        const insert = screen.getByRole('button', { name: 'Insert' });
        expect(insert).toHaveAttribute('aria-expanded', 'false');
        await user.click(insert);
        expect(insert).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('button', { name: 'Reusable components' })).toBeVisible();
        expect(container).not.toHaveTextContent(/code component|code_component|open code|code file|AI block|show this instance|Part0123/i);
        await user.click(screen.getByRole('button', { name: 'Change with AI' }));
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining(title), { nodeId: id });
        await user.click(screen.getByRole('button', { name: 'All components' }));
        const ribbon = container.querySelector<HTMLElement>('#app-studio-full-ribbon');
        expect(within(ribbon!).getByRole('button', { name: new RegExp(title) })).toBeVisible();
        expect(container).not.toHaveTextContent(/code component|open code|React block|custom block|All files/i);
    });

    it('keeps values, screen and variable bindings accessible and opens the normal action picker for unwired events', async () => {
        const askAi = vi.fn();
        const onCommit = vi.fn<(next: AppDefinition) => void>();
        const user = userEvent.setup();
        render(inCodeEditor(<Selection onCommit={onCommit} />, app(), { hasAssistant: true, askAi }));
        await user.selectOptions(screen.getByRole('combobox', { name: 'More details' }), 'Main');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Current state' }), 'progress');
        await user.click(screen.getByRole('button', { name: 'Manage actions in Behaviour' }));
        expect(screen.queryByText(/nothing to react to/)).toBeNull();
        const start = () => screen.getByRole('combobox', { name: 'Action for the event Start work' });
        const pickResult = screen.getByRole('combobox', { name: 'Action for the event Check' });
        expect([...pickResult.querySelectorAll('option')].map(o => o.value)).toEqual(['', 'act_ok']);
        await user.click(screen.getAllByRole('button', { name: 'Set up with AI' })[0]);
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining(title), { nodeId: id, event: 'start' });
        await user.selectOptions(start(), '__new:toast');
        const next = onCommit.mock.calls.at(-1)?.[0];
        const action = (start() as HTMLSelectElement).value;
        expect(next?.actions?.[action]?.kind).toBe('toast');
        expect(findNode(next, id)?.node.props).toMatchObject({
            values: node.props.values, targets: { more: 'scr_main' }, vars: { status: 'progress' },
            events: { start: action, reset: 'act_reset' },
        });
        expect(onCommit).toHaveBeenCalledTimes(3);
        await user.selectOptions(start(), '');
        expect(findNode(onCommit.mock.calls.at(-1)?.[0], id)?.node.props?.events).toEqual({ reset: 'act_reset' });
    });

    it('never grants a collaborator the right to wire events or variables', async () => {
        const user = userEvent.setup();
        render(inCodeEditor(
            <BuildRightsContext.Provider value={{ buildRole: 'builder' }}>
                <Selection onCommit={vi.fn()} />
                <CodePaletteGroup disabled={false} onAdd={vi.fn()} query="" />
            </BuildRightsContext.Provider>, app(),
        ));
        expect(screen.getByRole('button', { name: new RegExp(title) })).toBeDisabled();
        expect(screen.getByRole('combobox', { name: 'Current state' })).toBeDisabled();
        await user.click(screen.getByRole('radio', { name: 'Behaviour' }));
        expect(screen.getByRole('combobox', { name: 'Action for the event Start work' })).toBeDisabled();
        expect(screen.getAllByRole('button', { name: 'Set up with AI' })[0]).toBeDisabled();
    });

    it('retains placement by name in a mixed palette and keeps legacy source tools off the visual selection', async () => {
        const onAdd = vi.fn();
        const user = userEvent.setup();
        render(inCodeEditor(
            <CodePaletteGroup disabled={false} onAdd={onAdd} query="progress" />,
            app({ codeComponents: { Legacy: { label: 'Older part' }, [component]: visual } }),
        ));
        const card = screen.getByRole('button', { name: new RegExp(title) });
        expect(screen.queryByRole('button', { name: 'Open code' })).toBeNull();
        expect(screen.queryByText('Older part')).toBeNull();
        await user.tab();
        expect(card).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(onAdd).toHaveBeenCalledWith(node.type, component);
    });

    it('names declared events, links and publication issues without exposing implementation IDs', () => {
        const definition = app();
        expect(collectNodes(definition)[0].label).toBe(title + ' · Main');
        expect(nodeLabel(definition, id)).toBe('“' + title + '”');
        expect(logicRows(definition).filter(r => r.nodeId === id).map(row => row.surfaceLabel)).toEqual([title, title, title]);
        expect(visualComponentName(app({ codeComponents: { [component]: { visual: true } } }), component)).toBe('Component');
        expect(visualComponentName(app({ codeComponents: { OrderSummary: { visual: true } } }), 'OrderSummary')).toBe('Order Summary');
        const generated = (name: string) => app({ codeComponents: { [name]: { label: name, visual: true } } });
        expect(visualComponentName(generated('OrderSummary'), 'OrderSummary')).toBe('Order Summary');
        expect(visualComponentName(generated(component), component)).toBe('Component');
        expect(visualComponentName(app(), 'constructor')).toBeNull();
    });
});
