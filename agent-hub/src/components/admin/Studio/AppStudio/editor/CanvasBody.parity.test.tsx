import { DndContext } from '@dnd-kit/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { asResponse, jsonAnswer } from '@/test/http';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import Canvas from './Canvas';
import { AppEditorProvider, useAppEditor } from '../state/AppEditorContext';
import { KITCHEN_SINK } from '../state/sampleDefinitions';
import type { AppDefinition } from '../inspector/appDefinition';

/*
 * Edit == Preview, as far as the canvas can promise it: the screen being built renders
 * inside the app's own shell, with the app's variables, and the editor's wrapper adds no
 * layout box between a cell and its component.
 */

const heading = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
    id, type: 'heading', visible: true, props: { text, level: 2 }, style: { span: 12 }, ...extra,
});

const definition = {
    schemaVersion: 3,
    meta: { name: 'Parity desk' },
    theme: { ...(KITCHEN_SINK.theme || {}), appearance: 'dark' },
    homeScreenId: 'scr_home',
    variables: [
        { name: 'days', type: 'number', default: 30 },
        { name: 'label', type: 'text', default: '', derived: { expr: "'last ' + vars.days + ' days'" } },
    ],
    screens: [
        {
            id: 'scr_home', name: 'Home', showInNav: true, maxWidth: 'medium',
            sections: [
                { id: 'sec_open', children: [heading('cmp_title', 'Title', { computed: { text: "'Showing ' + vars.label" } })] },
                { id: 'sec_managers', visibleToRoles: ['manager'], children: [heading('cmp_mgr', 'Managers only')] },
            ],
        },
        { id: 'scr_other', name: 'Other', showInNav: true, sections: [{ id: 'sec_other', children: [heading('cmp_other', 'Other screen')] }] },
    ],
    actions: {},
} as unknown as AppDefinition;

const app = { id: 'app-parity', name: 'Parity desk', definition, version: 1, definitionVersion: 1 };

const editor: { current: ReturnType<typeof useAppEditor> | null } = { current: null };
function Capture() {
    const ctx = useAppEditor();
    useEffect(() => { editor.current = ctx; });
    return null;
}

function renderCanvas(source: AppDefinition = definition) {
    const current = { ...app, definition: source };
    return render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <AppEditorProvider app={current}>
                <DndContext>
                    <Canvas app={current} onCommit={vi.fn()} />
                    <Capture />
                </DndContext>
            </AppEditorProvider>
        </QueryClientProvider>,
    );
}

const dispatch = (action: Parameters<NonNullable<typeof editor.current>['dispatch']>[0]) => act(() => { editor.current!.dispatch(action); });

function rolePreview(): AppDefinition {
    const button = { id: 'cmp_go', type: 'button', visible: true, onClick: 'act_go', props: { label: 'Open orders' } };
    const table = { id: 'cmp_grid', type: 'data_grid', visible: true, props: { source: { kind: 'records', tableId: 'tbl_orders' } } };
    return {
        ...definition,
        variables: [{ name: 'draft', type: 'text', default: 'initial', scope: 'screen' }],
        screens: [
            { id: 'scr_home', name: 'Home', showInNav: true, sections: [{ id: 'sec_home', children: [
                heading('cmp_state', 'State', { computed: { text: 'vars.draft' } }), button,
            ] }] },
            { id: 'scr_orders', name: 'Orders', visibleToRoles: ['manager'], sections: [{ id: 'sec_orders', children: [table] }] },
        ],
        actions: {
            act_go: { kind: 'sequence', steps: [
                { kind: 'set_variable', name: 'draft', value: { kind: 'static', value: 'editing' } },
                { kind: 'navigate', screenId: 'scr_orders' },
            ] },
        },
    } as unknown as AppDefinition;
}

describe('CanvasBody — Edit looks like Preview', () => {
    it('checks a preview action against the active role, keeps screen values on refusal and loads only permitted data', async () => {
        const user = userEvent.setup();
        const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => asResponse(jsonAnswer({ records: [] })));
        const reads = () => request.mock.calls.some(([url]) => String(url).includes('tbl_orders'));
        try {
            renderCanvas(rolePreview());
            dispatch({ type: 'set_mode', mode: 'preview' });
            dispatch({ type: 'set_preview_role', role: 'viewer' });
            await user.click(await screen.findByText('Open orders'));
            expect(editor.current?.screenId).toBe('scr_home');
            expect(await screen.findByText('editing')).toBeTruthy();
            expect(reads()).toBe(false);
            dispatch({ type: 'set_preview_role', role: 'manager' });
            await user.click(await screen.findByText('Open orders'));
            await waitFor(() => expect(editor.current?.screenId).toBe('scr_orders'));
            await waitFor(() => expect(reads()).toBe(true));
            request.mockClear();
            dispatch({ type: 'set_preview_role', role: 'viewer' });
            expect(await screen.findByText(/don’t have access to this page/)).toBeTruthy();
            expect(reads()).toBe(false);
        } finally {
            request.mockRestore();
        }
    });

    it('mounts the app shell around the edit surface: brand, navigation, one scroller inside <main>', () => {
        const { container } = renderCanvas();
        expect(container.querySelector('[data-edit-canvas]')).not.toBeNull();
        const shell = container.querySelector('.app-shell');
        expect(shell).not.toBeNull();
        expect(screen.getByRole('navigation', { name: 'App screens' })).toBeInTheDocument();
        expect(screen.getByText('Parity desk')).toBeInTheDocument();
        const surface = container.querySelector('.ase-surface');
        expect(surface?.parentElement?.tagName).toBe('MAIN');
        // The app's stylesheet root is the shell's <main>, as in the run view; never the scroller.
        expect(surface?.classList.contains('app-shell')).toBe(false);
    });

    it('a nav item switches the screen being edited', async () => {
        renderCanvas();
        const nav = screen.getByRole('navigation', { name: 'App screens' });
        act(() => { (nav.querySelector('button:not([aria-current])') as HTMLButtonElement).click(); });
        await waitFor(() => expect(editor.current?.screenId).toBe('scr_other'));
        expect(screen.getByText('Other screen')).toBeInTheDocument();
    });

    it('puts the screen under the same shell ground and appearance in Edit and in Preview', () => {
        const { container } = renderCanvas();
        const shellIn = () => container.querySelector('.app-shell') as HTMLElement;
        const edit = { appearance: shellIn().getAttribute('data-app-appearance'), ground: shellIn().style.background, cls: shellIn().className };
        expect(container.querySelector('.app-shell [data-app-screen="scr_home"]')).not.toBeNull();
        dispatch({ type: 'set_mode', mode: 'preview' });
        const preview = { appearance: shellIn().getAttribute('data-app-appearance'), ground: shellIn().style.background, cls: shellIn().className };
        expect(container.querySelector('.app-shell [data-app-screen="scr_home"]')).not.toBeNull();
        expect(edit).toEqual(preview);
        expect(edit.appearance).toBe('dark');
    });

    it('renders a derived variable at its starting value in Edit, never "undefined"', () => {
        renderCanvas();
        expect(screen.getByText('Showing last 30 days')).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
    });

    it('follows the previewed role: a section that appears gets its chip, one that goes loses it', () => {
        const { container } = renderCanvas();
        const chips = () => [...container.querySelectorAll('[data-section-chip]')].map((el) => el.getAttribute('data-section-chip'));
        expect(chips()).toEqual(['sec_open', 'sec_managers']);
        dispatch({ type: 'set_preview_role', role: 'viewer' });
        expect(container.querySelector('[data-section-id="sec_managers"]')).toBeNull();
        expect(chips()).toEqual(['sec_open']);
        dispatch({ type: 'set_preview_role', role: 'manager' });
        expect(chips()).toEqual(['sec_open', 'sec_managers']);
        // The chip sits in the LIVE section element, not in a detached one.
        expect(container.querySelector('[data-section-id="sec_managers"] [data-section-chip]')).not.toBeNull();
    });

    // React picks the animationend name it listens for once, by feature detection; jsdom
    // offers no AnimationEvent, so send the event under every name React may have chosen.
    const animationEnd = (el: Element) => act(() => {
        for (const type of ['animationend', 'webkitAnimationEnd', 'MozAnimationEnd', 'oanimationend']) {
            el.dispatchEvent(new Event(type, { bubbles: true }));
        }
    });

    it("keeps a cell's reveal pulse when a descendant's animation ends first", () => {
        const { container } = renderCanvas();
        dispatch({ type: 'set_recent_ids', ids: ['cmp_title'] });
        const cell = container.querySelector('[data-node-id="cmp_title"]') as HTMLElement;
        expect(cell.classList.contains('ase-added-pulse')).toBe(true);
        const inner = cell.querySelector('h1, h2, h3') as HTMLElement;
        animationEnd(inner);
        expect(editor.current?.recentlyAddedIds.has('cmp_title')).toBe(true);
        animationEnd(cell);
        expect(editor.current?.recentlyAddedIds.has('cmp_title')).toBe(false);
    });

    it('lays the component out as a direct child of its cell: the wrapper between them draws no box', () => {
        const { container } = renderCanvas();
        const cell = container.querySelector('[data-node-id="cmp_title"]') as HTMLElement;
        const body = cell.querySelector(':scope > .ase-node-body') as HTMLElement;
        expect(body).not.toBeNull();
        // editor.css makes .ase-node-body `display: contents`; it carries `inert` and no
        // layout class of its own, and the component's root is its direct child.
        expect(body.className.split(/\s+/).filter((c) => c !== 'ase-node-body' && c !== '[pointer-events:none]')).toEqual([]);
        expect(body.hasAttribute('inert')).toBe(true);
        expect(body.querySelector(':scope > h1, :scope > h2, :scope > h3')).not.toBeNull();
        // No containment: it clipped shadows, focus rings and a child's selection toolbar.
        expect(cell.style.contain).toBe('');
    });

    it('does not put the screen-size switch over the canvas', () => {
        const { container } = renderCanvas();
        expect(container.querySelector('[data-testid="canvas-breakpoint-switch"]')).toBeNull();
    });
});
