import { createRequire } from 'node:module';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import InspectorPanel from './InspectorPanel';
import { nodeLabel } from './nodeLabel';
import { setAdvancedMode } from '../editor/advancedMode';
import { getComponentEntry } from '../runtime/componentRegistry';
import { AppEditorProvider, useAppEditor } from '../state/AppEditorContext';
import { findNode, collectIds } from '../state/definitionOps';
import { KITCHEN_SINK } from '../state/sampleDefinitions';

// ActionsSection / AutomationPicker resolve automation titles through the house
// automations API — stub the network away. One object for every call, as the real
// hook memoises what it returns: an effect that depends on it must not see a new one per render.
vi.mock('@/hooks/useAutomationApi', () => {
    const api = { listAutomations: vi.fn(async () => ({ automations: [] })) };
    return { default: () => api, safeText: vi.fn(async () => '') };
});

// The catalog-driven SpecPanel (the fallback Content panel — divider reaches
// it since `orientation`) reads the catalog through react-query, so the panel
// tree needs a provider; seed the real server catalog instead of a network.
const nodeRequire = createRequire(import.meta.url);
const { buildCatalog } = nodeRequire('../../../../../../../server/appStudio/componentSpecs.js');
const CATALOG = JSON.parse(JSON.stringify(buildCatalog()));

/** Drives the editor store the way the shell would (select + stream lock). */
function Driver({ nodeId = null, lock = false }) {
    const { dispatch } = useAppEditor();
    useEffect(() => {
        dispatch({ type: 'select_node', nodeId });
        dispatch({ type: 'set_stream_lock', streamLock: lock });
    }, [dispatch, nodeId, lock]);
    return null;
}

async function renderPanel({ nodeId = null, lock = false } = {}) {
    const onCommit = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['studio-apps', 'catalog'], CATALOG);
    const utils = render(
        <QueryClientProvider client={client}>
            <AppEditorProvider app={{ definition: KITCHEN_SINK, version: 1 }}>
                <Driver nodeId={nodeId} lock={lock} />
                <InspectorPanel onCommit={onCommit} />
            </AppEditorProvider>
        </QueryClientProvider>,
    );
    // Let ActionsSection's (mocked) listAutomations promise settle.
    await act(async () => {});
    return { onCommit, ...utils };
}

/**
 * The redesign (P2) split the panel into two tabs — Look (Content + Style) and
 * Behaviour (Actions + Logic) — and moved the action-kind select under an "All
 * options" disclosure. Everything these tests pin still exists; reaching some
 * of it is now one click deeper, so the click is part of the test.
 */
// The Actions and Logic accordions belong to Advanced mode; the plain tab is a summary.
afterEach(() => setAdvancedMode(false));
// The editors are a module of their own that loads when Advanced mode shows them, so wait for it.
async function showBehaviour() {
    setAdvancedMode(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Behaviour' }));
    await screen.findByText('Logic');
}
function openDisclosures() {
    for (const button of screen.queryAllByRole('button', { expanded: false })) {
        if (/all options/i.test(button.textContent || '')) fireEvent.click(button);
    }
}

describe('InspectorPanel — selection modes', () => {
    it('shows the ThemePanel when nothing is selected', async () => {
        await renderPanel();
        expect(screen.getByTestId('theme-panel')).toBeInTheDocument();
        expect(screen.getByText('App theme')).toBeInTheDocument();
        expect(screen.getByRole('radiogroup', { name: 'Theme primary color' })).toBeInTheDocument();
    });

    it('selecting a button renders ButtonInspector + Style + Actions', async () => {
        await renderPanel({ nodeId: 'cmp_refre1' });
        // Header: the component's OWN NAME is the heading, the type is the
        // eyebrow above it. Showing "Button" as the heading told the author the
        // one thing they already knew — they had just clicked the button — and
        // never which of four buttons was selected.
        const heading = screen.getByRole('heading', { name: 'Refresh' });
        // The eyebrow sits directly above the heading. Scoped to that block on
        // purpose — "Button" also appears in the Style knobs ("Button variant"),
        // and a document-wide text match would pass on the wrong element.
        expect(heading.parentElement.textContent).toContain('Button');
        expect(screen.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
        // Look tab: Content (per-type panel from the registry) + Style with the
        // button's knobs (span slider present).
        expect(screen.getByDisplayValue('Refresh')).toBeInTheDocument();
        expect(screen.getByText('Style')).toBeInTheDocument();
        expect(document.querySelector('input[type="range"]')).toBeTruthy();
        // Behaviour tab: Actions — the button's onClick is wired to act_fetch1
        // — and Logic.
        await showBehaviour();
        expect(screen.getByText('Actions')).toBeInTheDocument();
        expect(screen.getByRole('combobox', { name: 'Action for onClick' })).toHaveValue('act_fetch1');
        expect(screen.getByText('Logic')).toBeInTheDocument();
        // …and the two halves are genuinely separate: Style is not in Behaviour.
        expect(screen.queryByText('Content')).toBeNull();
    });

    it('without Advanced mode the Behaviour tab is a summary, with no Actions or Logic accordions', async () => {
        await renderPanel({ nodeId: 'cmp_refre1' });
        const user = userEvent.setup();
        await user.click(screen.getByRole('radio', { name: 'Behaviour' }));
        expect(screen.getByTestId('behaviour-summary')).toBeInTheDocument();
        expect(screen.queryByText('Actions')).toBeNull();
        expect(screen.queryByText('Logic')).toBeNull();
        const toggle = screen.getByRole('switch', { name: 'Advanced mode' });
        await user.click(toggle);
        expect(await screen.findByText('Actions')).toBeInTheDocument();
        await user.click(toggle);
        expect(screen.queryByText('Actions')).toBeNull();
    });

    it('selecting a section (sec_*) shows the section style knobs', async () => {
        await renderPanel({ nodeId: 'sec_dash01' });
        expect(screen.getByRole('heading', { name: 'Section' })).toBeInTheDocument();
        // The sliders a section takes: padding and gap, and since the band look
        // its own spacing and border width; background enum (a select since the
        // look pass); no Content/Actions sections.
        const sliders = Array.from(document.querySelectorAll('input[type="range"]'))
            .map((el) => el.parentElement.parentElement.textContent.replace(/\d+$/, ''));
        expect(sliders).toEqual(['Padding', 'Gap', 'Space above', 'Space below', 'Border width']);
        expect(screen.getByRole('combobox', { name: 'Background' })).toBeInTheDocument();
        expect(screen.queryByText('Actions')).toBeNull();
    });

    it('non-event types get no Actions section, and say why', async () => {
        await renderPanel({ nodeId: 'cmp_headg1' });
        await showBehaviour();
        expect(screen.queryByText('Actions')).toBeNull();
        // An empty Behaviour tab reads as a loading failure. A type with no
        // events has none to have, and the panel says so.
        expect(screen.getByText(/nothing to react to/i)).toBeInTheDocument();
    });
});

describe('InspectorPanel — panel registry coverage', () => {
    // One fixture node per component type (KITCHEN_SINK exercises all 19).
    const NODES = {
        heading: 'cmp_headg1', text: 'cmp_intro1', button: 'cmp_refre1',
        image: 'cmp_image1', divider: 'cmp_divid1', spacer: 'cmp_space1',
        callout: 'cmp_callo1', stat: 'cmp_stat01', keyValue: 'cmp_keyva1',
        table: 'cmp_table1', list: 'cmp_list01', card: 'cmp_card01',
        form: 'cmp_form01', input_text: 'cmp_insub1', input_textarea: 'cmp_indet1',
        input_number: 'cmp_inqty1', input_select: 'cmp_inpri1',
        input_checkbox: 'cmp_intfy1', input_date: 'cmp_indue1',
    };

    it('mounts an inspector for every one of the 19 types', async () => {
        for (const [type, nodeId] of Object.entries(NODES)) {
            const { unmount } = await renderPanel({ nodeId });
            const label = getComponentEntry(type).label;
            // The TYPE moved from the heading to the eyebrow, and the heading
            // now carries the component's own text. Both must be there: an
            // eyebrow alone would leave a nameless component headed by nothing,
            // and a heading alone would lose which kind of thing it is.
            const heading = screen.getByRole(
                'heading',
                { name: nodeLabel(findNode(KITCHEN_SINK, nodeId).node) },
            );
            expect(heading, `type '${type}' did not render its inspector header`).toBeInTheDocument();
            expect(
                heading.parentElement.textContent,
                `type '${type}' did not render its type eyebrow`,
            ).toContain(label);
            // Every type has Style AND Content — divider joined Content when
            // it gained `orientation` (rendered by the SpecPanel fallback).
            expect(screen.getByText('Style')).toBeInTheDocument();
            expect(screen.getByText('Content')).toBeInTheDocument();
            unmount();
        }
    });
});

describe('InspectorPanel — Studio scope in the Content panel', () => {
    // A content panel's formula fields resolve variables (and live-evaluate)
    // only inside a StudioScopeProvider; without one the picker is empty and
    // every preview reads "—".
    const STAT_APP = {
        schemaVersion: 2,
        meta: { name: 'Scope', description: '', icon: 'LayoutGrid' },
        theme: { primary: '#0F766E', radius: 'md', density: 'comfortable', fontScale: 'md', appearance: 'auto' },
        homeScreenId: 'scr_scope1',
        screens: [{
            id: 'scr_scope1', name: 'S', icon: null, showInNav: true, maxWidth: 'medium',
            sections: [{
                id: 'sec_scope1', style: {},
                children: [{
                    id: 'cmp_scope1', type: 'stat', visible: true,
                    props: { label: 'Who', value: { kind: 'formula', expr: 'currentUser.name' }, caption: null, icon: null },
                    style: { span: 3 },
                }],
            }],
        }],
        actions: {},
    };

    it('live-evaluates a content-panel formula against the Studio sample scope', async () => {
        // The editor always runs under the app's query client; "More options"
        // reads the catalog through it.
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={client}>
                <AppEditorProvider app={{ definition: STAT_APP, version: 1 }}>
                    <Driver nodeId="cmp_scope1" />
                    <InspectorPanel onCommit={vi.fn()} />
                </AppEditorProvider>
            </QueryClientProvider>,
        );
        await act(async () => {});
        expect(screen.getByDisplayValue('currentUser.name')).toBeInTheDocument();
        expect(screen.getByText('Alex Rivera')).toBeInTheDocument();
    });
});

describe('InspectorPanel — streamLock', () => {
    it('disables all inputs while the AI builder streams', async () => {
        await renderPanel({ nodeId: 'cmp_refre1', lock: true });
        expect(screen.getByDisplayValue('Refresh')).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Duplicate' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
        expect(screen.getByRole('combobox', { name: 'Button variant' })).toBeDisabled();
        // The lock has to reach the Behaviour tab too — a panel that disables
        // only what happens to be on screen is a lock with a hole in it.
        await showBehaviour();
        expect(screen.getByRole('combobox', { name: 'Action for onClick' })).toBeDisabled();
        openDisclosures();
        expect(screen.getByRole('combobox', { name: 'Action kind' })).toBeDisabled();
    });
});

describe('InspectorPanel — header ops', () => {
    it('Duplicate commits a definition with a fresh copy of the node', async () => {
        const user = userEvent.setup();
        const { onCommit } = await renderPanel({ nodeId: 'cmp_refre1' });
        await user.click(screen.getByRole('button', { name: 'Duplicate' }));
        expect(onCommit).toHaveBeenCalledTimes(1);
        const next = onCommit.mock.calls[0][0];
        expect(collectIds(next).size).toBe(collectIds(KITCHEN_SINK).size + 1);
        expect(findNode(next, 'cmp_refre1')).toBeTruthy();
    });

    it('Delete on a childless node commits removal without a confirm dialog', async () => {
        const user = userEvent.setup();
        const { onCommit } = await renderPanel({ nodeId: 'cmp_refre1' });
        await user.click(screen.getByRole('button', { name: 'Delete' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(findNode(onCommit.mock.calls[0][0], 'cmp_refre1')).toBeNull();
    });

    it('Delete on a container with children asks for confirmation first', async () => {
        const user = userEvent.setup();
        const { onCommit } = await renderPanel({ nodeId: 'cmp_form01' });
        await user.click(screen.getByRole('button', { name: 'Delete' }));
        expect(onCommit).not.toHaveBeenCalled();
        const dialog = screen.getByRole('dialog');
        expect(dialog).toBeInTheDocument();
        // The header IconButton and the dialog confirm are both named
        // "Delete" — click the one inside the dialog explicitly.
        const confirm = Array.from(dialog.querySelectorAll('button'))
            .find((b) => b.textContent?.trim() === 'Delete');
        expect(confirm).toBeTruthy();
        await user.click(confirm);
        await act(async () => {});
        expect(onCommit).toHaveBeenCalled();
        const next = onCommit.mock.calls.at(-1)[0];
        expect(findNode(next, 'cmp_form01')).toBeNull();
        expect(findNode(next, 'cmp_insub1')).toBeNull(); // children go with it
    });
});

describe('InspectorPanel — drafts stay with the node they were typed for', () => {
    const timeline = (id, rowLimit) => ({
        id, type: 'timeline', visible: true,
        props: { source: { kind: 'static', value: [] }, titleKey: 'title', dateKey: 'due', descriptionKey: 'owner', icon: null, rowLimit, emptyText: 'Nothing yet.' },
        style: { span: 6, size: 'md' },
    });

    it('commits an emptied number box to its own node and does not leak it into the next one of the same type', async () => {
        const user = userEvent.setup();
        const definition = structuredClone(KITCHEN_SINK);
        definition.screens[0].sections[0].children.push(timeline('cmp_tla', 10), timeline('cmp_tlb', 20));
        const onCommit = vi.fn();
        const store = { dispatch: null };
        const Grab = () => {
            const { dispatch } = useAppEditor();
            useEffect(() => { store.dispatch = dispatch; });
            return null;
        };
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        client.setQueryData(['studio-apps', 'catalog'], CATALOG);
        const { container } = render(
            <QueryClientProvider client={client}>
                <AppEditorProvider app={{ definition, version: 1 }}>
                    <Grab />
                    <InspectorPanel onCommit={onCommit} />
                </AppEditorProvider>
            </QueryClientProvider>,
        );
        await act(async () => {});
        act(() => store.dispatch({ type: 'select_node', nodeId: 'cmp_tla' }));
        await act(async () => {});
        const box = () => container.querySelector('input[type="number"]');
        await user.clear(box());
        expect(box().value).toBe('');

        // The canvas moves the selection on pointerdown, before any blur.
        act(() => store.dispatch({ type: 'select_node', nodeId: 'cmp_tlb' }));
        await act(async () => {});

        // B shows its own value, not A's empty draft…
        expect(box().value).toBe('20');
        // …A's pending edit was committed to A…
        expect(onCommit).toHaveBeenCalledTimes(1);
        const committed = onCommit.mock.calls[0][0];
        expect(findNode(committed, 'cmp_tla').node.props.rowLimit).not.toBe(10);
        expect(findNode(committed, 'cmp_tlb').node.props.rowLimit).toBe(20);
        // …and leaving B's box untouched commits nothing more.
        await user.click(box());
        await user.tab();
        expect(onCommit).toHaveBeenCalledTimes(1);
    });
});
