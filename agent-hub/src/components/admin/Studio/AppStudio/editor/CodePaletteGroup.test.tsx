import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { codeApp, ENTRY, inCodeEditor, serveCode, stopServing } from '../code/codeEditor.testkit';
import type { AppDefinition } from '../inspector/appDefinition';
import { findNode } from '../state/definitionOps';
import CodePaletteGroup, { declaredCodeComponents } from './CodePaletteGroup';
import ComponentRibbon from './ComponentRibbon';
import { buildNode } from './dnd';

describe('CodePaletteGroup', () => {
    it('places a declared component from the palette as a code_component naming it', () => {
        const onCommit = vi.fn<(def: AppDefinition) => void>();
        render(inCodeEditor(<ComponentRibbon onCommit={onCommit} hideCollapse />));
        // A plain click: a pointer press on a draggable card starts dnd-kit's drag, which eats the click.
        act(() => { screen.getByRole('button', { name: /Order table/ }).click(); });
        const def = onCommit.mock.calls[0][0];
        const placed = def.screens?.[0]?.sections?.[0]?.children?.[0];
        expect(placed && findNode(def, placed.id)?.node).toMatchObject({ type: 'code_component', props: { component: 'OrderTable' } });
    });

    it('"Open code" shows the build and the component\'s entry file in an editor, in a panel on the right', async () => {
        serveCode(() => ({ body: {} }));
        try {
            render(inCodeEditor(<CodePaletteGroup disabled={false} query="" onAdd={() => {}} />));
            await userEvent.click(screen.getByRole('button', { name: 'Open code' }));
            const drawer = await screen.findByRole('dialog');
            expect(within(drawer).getByText('The build has errors.')).toBeInTheDocument();
            expect(within(drawer).getByRole('button', { name: `${ENTRY}, line 3: Property "totl" does not exist.` })).toBeInTheDocument();
            expect(within(drawer).getByRole('textbox', { name: 'TypeScript code' })).toHaveValue('export function OrderTable() { return null; }');
            expect(drawer.querySelector(`[data-code-file="${ENTRY}"]`)).not.toBeNull();
            expect(within(drawer).getAllByRole('button', { name: /\.tsx?$/ }).map((b) => b.textContent)).toEqual([ENTRY, 'lib/sum.ts']);
        } finally {
            stopServing();
        }
    });

    it('never offers a nameless code component: with none declared it says so in one short line, what one is in its tooltip, and asks the builder through Edit', async () => {
        const onCommit = vi.fn();
        const askAi = vi.fn();
        render(inCodeEditor(<ComponentRibbon onCommit={onCommit} query="code" hideCollapse />, codeApp({ codeComponents: undefined, code: undefined }), { askAi }));
        expect(screen.queryByRole('button', { name: /^Code component/ })).toBeNull();
        const line = screen.getByText('No code components yet.');
        expect(line).toHaveAttribute('title', expect.stringMatching(/^A code component is a part of the screen made to measure in code/));
        expect(line.closest('[data-code-palette-empty]')?.textContent).toBe('No code components yet.Edit');
        await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
        expect(askAi).toHaveBeenCalledWith('Make a code component that ');
        expect(onCommit).not.toHaveBeenCalled();
        expect(buildNode('code_component')).toBeNull();
        expect(buildNode('code_component', 'OrderTable')?.props).toMatchObject({ component: 'OrderTable' });
    });

    it('the tooltip of a component the builder writes is a sentence for a person, never the builder\'s instructions', () => {
        render(inCodeEditor(<ComponentRibbon onCommit={() => {}} query="block" hideCollapse />, codeApp({ codeComponents: undefined, code: { off: 'Off here.' } })));
        for (const name of ['React block', 'Custom block']) {
            act(() => { screen.getByRole('button', { name: new RegExp(`^${name}`) }).focus(); });
            const tip = screen.getByRole('tooltip');
            expect(tip).toHaveTextContent(/Ask the builder to change it\./);
            expect(tip.textContent).not.toMatch(/app_|props\.|\{ /);
        }
        expect(screen.queryByText('No code components yet.'), 'hidden while code components are off').toBeNull();
    });

    it('a search for "code" shows the code group and no "no match" line beside it, with or without components; one that matches nothing says so once', () => {
        const { unmount } = render(inCodeEditor(<ComponentRibbon onCommit={() => {}} query="code" hideCollapse />));
        expect(screen.getByRole('button', { name: /Order table/ })).toBeInTheDocument();
        expect(screen.queryByText(/No components match/)).toBeNull();
        unmount();
        const none = render(inCodeEditor(<ComponentRibbon onCommit={() => {}} query="code" hideCollapse />, codeApp({ codeComponents: undefined, code: undefined }), { askAi: () => {} }));
        expect(screen.getByText('No code components yet.')).toBeInTheDocument();
        expect(screen.queryByText(/No components match/)).toBeNull();
        none.unmount();
        render(inCodeEditor(<ComponentRibbon onCommit={() => {}} query="zzqx" hideCollapse />));
        expect(screen.getAllByText(/No components match/)).toHaveLength(1);
    });

    it('a card explains what a code component is; the palette does not ask the server again on every mount, nor for a search that cannot show the group', async () => {
        const seen = serveCode(() => ({ body: {} }));
        try {
            render(inCodeEditor(<CodePaletteGroup disabled={false} query="" onAdd={() => {}} />));
            act(() => { screen.getByRole('button', { name: /Order table/ }).focus(); });
            expect(screen.getByRole('tooltip')).toHaveTextContent(/A part of the screen made to measure in code/);
            const empty = codeApp({ codeComponents: undefined, code: undefined });
            render(inCodeEditor(<CodePaletteGroup disabled={false} query="" onAdd={() => {}} />, empty, { askAi: () => {} }));
            render(inCodeEditor(<CodePaletteGroup disabled={false} query="table" onAdd={() => {}} />, empty, { askAi: () => {} }));
            await screen.findByText('No code components yet.');
            expect(seen.filter((r) => r.url.split('?')[0].endsWith('/code'))).toEqual([]);
        } finally {
            stopServing();
        }
    });

    it('is not there while the app declares none, or while code components are off for it', () => {
        expect(declaredCodeComponents(codeApp())).toEqual(['OrderTable']);
        expect(declaredCodeComponents(codeApp({ code: { off: 'Code components are off here.' } }))).toEqual([]);
        expect(declaredCodeComponents(codeApp({ codeComponents: undefined }))).toEqual([]);
    });
});
