import { fireEvent, render, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import useEditorHotkeys from './useEditorHotkeys';
import { AppEditorProvider, useAppEditor } from '../state/AppEditorContext';
import { getClipboard, hasClipboard, setClipboard } from '../state/clipboard';
import { findNode } from '../state/definitionOps';
import { KITCHEN_SINK } from '../state/sampleDefinitions';
import { stub } from '@/test/mocks';

// A harness that runs the hotkeys, keeps the reducer definition in sync via
// onCommit (so paste reads the freshest def), and exposes the live context.
const ctxRef: { current: ReturnType<typeof useAppEditor> | null } = { current: null };

function Harness({ onCommit, canvasVisible = true }: { onCommit: (...args: unknown[]) => void; canvasVisible?: boolean }) {
    const ctx = useAppEditor();
    useEffect(() => { ctxRef.current = ctx; });
    const commit = (def: unknown) => {
        onCommit(def);
        ctx.dispatch(stub<Parameters<typeof ctx.dispatch>[0]>({ type: 'set_definition', definition: def }));
    };
    useEditorHotkeys({ enabled: true, canvasVisible, onCommit: commit });
    return (
        <>
            <button type="button">inspector toggle</button>
            <div role="dialog"><span tabIndex={0}>inside dialog</span></div>
            <div data-node-id="cmp_headg1" tabIndex={0}>canvas node</div>
        </>
    );
}

function setup(props: { canvasVisible?: boolean } = {}) {
    const onCommit = vi.fn();
    const view = render(
        <AppEditorProvider app={{ id: 'app-1', definition: KITCHEN_SINK, version: 1 }}>
            <Harness onCommit={onCommit} {...props} />
        </AppEditorProvider>,
    );
    return { onCommit, ...view };
}

const meta = (key: string, extra = {}) => act(() => { fireEvent.keyDown(window, { key, metaKey: true, ...extra }); });

beforeEach(() => {
    setClipboard(null);
    ctxRef.current = null;
});

describe('useEditorHotkeys — clipboard', () => {
    it('copy → paste round-trips a re-id\'d clone selected + pulsed', () => {
        const { onCommit } = setup();

        // Select the dashboard heading, copy it, then paste.
        act(() => ctxRef.current!.dispatch({ type: 'select_node', nodeId: 'cmp_headg1' }));
        meta('c');
        expect(onCommit).not.toHaveBeenCalled(); // copy never mutates
        meta('v');

        expect(onCommit).toHaveBeenCalledTimes(1);
        const def = onCommit.mock.calls[0][0];

        // The paste landed right after the anchor with a FRESH id + cloned props.
        const original = findNode(KITCHEN_SINK, 'cmp_headg1').node;
        const section = def.screens.find((s: { id: unknown }) => s.id === 'scr_dash01').sections.find((s: { id: unknown }) => s.id === 'sec_dash01');
        const ids = section.children.map((c: { id: unknown }) => c.id);
        const anchorIdx = ids.indexOf('cmp_headg1');
        const pastedId = ids[anchorIdx + 1];

        expect(pastedId).not.toBe('cmp_headg1');
        const pasted = findNode(def, pastedId).node;
        expect(pasted.type).toBe(original.type);
        expect(pasted.props).toEqual(original.props);

        // Selection + pulse moved to the paste.
        expect([...ctxRef.current!.selectedNodeIds]).toEqual([pastedId]);
        expect(ctxRef.current!.recentlyAddedIds.has(pastedId)).toBe(true);
    });

    it('cut removes the selection in one commit and clears it', () => {
        const { onCommit } = setup();
        act(() => ctxRef.current!.dispatch({ type: 'select_node', nodeId: 'cmp_intro1' }));

        meta('x');

        expect(onCommit).toHaveBeenCalledTimes(1);
        const def = onCommit.mock.calls[0][0];
        expect(findNode(def, 'cmp_intro1')).toBeNull();
        expect(ctxRef.current!.selectedNodeIds.size).toBe(0);

        // The cut also stocked the clipboard: a following paste restores a clone.
        meta('v');
        expect(onCommit).toHaveBeenCalledTimes(2);
    });

    it('does nothing on paste with an empty clipboard', () => {
        const { onCommit } = setup();
        act(() => ctxRef.current!.dispatch({ type: 'select_node', nodeId: 'cmp_headg1' }));
        meta('v');
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('is suppressed while typing in an input', () => {
        const { onCommit } = setup();
        act(() => ctxRef.current!.dispatch({ type: 'select_node', nodeId: 'cmp_headg1' }));

        const input = document.createElement('input');
        document.body.appendChild(input);
        act(() => { fireEvent.keyDown(input, { key: 'c', metaKey: true }); });
        act(() => { fireEvent.keyDown(input, { key: 'v', metaKey: true }); });
        expect(onCommit).not.toHaveBeenCalled();
        input.remove();
    });
});

/**
 * Switching screens leaves the selection alone — the reducer's `set_screen`
 * does not clear it. So the paste target, taken from the anchor's section,
 * pointed at the screen you had LEFT: the copy landed off-screen, silently,
 * with the canvas in front of you unchanged.
 */
describe('useEditorHotkeys — paste lands on the screen being edited', () => {
    it('appends to the current screen when the selection is on another one', () => {
        const { onCommit } = setup();

        // Copy the dashboard heading…
        act(() => ctxRef.current!.dispatch({ type: 'select_node', nodeId: 'cmp_headg1' }));
        meta('c');

        // …switch to the form screen, WITHOUT clearing the selection…
        act(() => ctxRef.current!.dispatch({ type: 'set_screen', screenId: 'scr_form01' }));
        expect(ctxRef.current!.selectedNodeId).toBe('cmp_headg1');

        meta('v');
        const def = onCommit.mock.calls.at(-1)![0];

        // …and the copy is on the screen in front of you, not the one you left.
        const dashIds = def.screens.find((s: { id: unknown }) => s.id === 'scr_dash01')
            .sections.flatMap((sec: HTMLElement) => sec.children).map((c: { id: unknown }) => c.id);
        const formIds = def.screens.find((s: { id: unknown }) => s.id === 'scr_form01')
            .sections.flatMap((sec: HTMLElement) => sec.children).map((c: { id: unknown }) => c.id);
        const before = KITCHEN_SINK.screens!.find((s) => s.id === 'scr_dash01')!
            .sections!.flatMap((sec) => sec.children).length;

        expect(dashIds).toHaveLength(before);
        expect(formIds).toContain(
            formIds.find((id: string) => !KITCHEN_SINK.screens!.find((s) => s.id === 'scr_form01')!
                .sections!.flatMap((sec) => sec.children).some((c) => c!.id === id)),
        );
    });
});

describe('useEditorHotkeys — selection keys act only on what the user can see', () => {
    const select = (ids: string[]) => act(() => ctxRef.current!.dispatch({ type: 'select_many', ids }));

    it('ignores delete, cut, copy and duplicate while the canvas is hidden behind another view', async () => {
        const { onCommit } = setup({ canvasVisible: false });
        select(['cmp_headg1']);
        const user = userEvent.setup();
        await user.keyboard('{Backspace}');
        await user.keyboard('{Meta>}x{/Meta}');
        await user.keyboard('{Meta>}d{/Meta}');
        await user.keyboard('{Meta>}c{/Meta}');
        expect(onCommit).not.toHaveBeenCalled();
        expect(hasClipboard()).toBe(false);
    });

    it('ignores delete, cut and duplicate when the anchor is on another screen', async () => {
        const { onCommit } = setup();
        select(['cmp_headg1']);
        act(() => ctxRef.current!.dispatch({ type: 'set_screen', screenId: 'scr_form01' }));
        const user = userEvent.setup();
        await user.keyboard('{Delete}');
        await user.keyboard('{Meta>}x{/Meta}');
        await user.keyboard('{Meta>}d{/Meta}');
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('does not delete after the user used a button or sits in a dialog, but does after clicking a canvas node', async () => {
        const { onCommit, getByText } = setup();
        select(['cmp_headg1']);
        const user = userEvent.setup();
        await user.click(getByText('inspector toggle'));
        await user.keyboard('{Backspace}');
        await user.click(getByText('inside dialog'));
        await user.keyboard('{Backspace}');
        expect(onCommit).not.toHaveBeenCalled();

        await user.click(getByText('canvas node'));
        await user.keyboard('{Backspace}');
        expect(onCommit).toHaveBeenCalledTimes(1);
    });
});

describe('useEditorHotkeys — duplicate and clipboard edge cases', () => {
    it('Cmd+D duplicates every root of a multi-selection and selects the copies', async () => {
        const { onCommit } = setup();
        act(() => ctxRef.current!.dispatch({ type: 'select_many', ids: ['cmp_headg1', 'cmp_intro1'] }));
        await userEvent.setup().keyboard('{Meta>}d{/Meta}');
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(ctxRef.current!.selectedNodeIds.size).toBe(2);
        for (const id of ctxRef.current!.selectedNodeIds) expect(['cmp_headg1', 'cmp_intro1']).not.toContain(id);
    });

    it('copy or cut with only a section selected keeps the earlier copy and the selection', async () => {
        const { onCommit } = setup();
        act(() => ctxRef.current!.dispatch({ type: 'select_node', nodeId: 'cmp_headg1' }));
        const user = userEvent.setup();
        await user.keyboard('{Meta>}c{/Meta}');
        const before = getClipboard();
        expect(before?.nodes).toHaveLength(1);

        act(() => ctxRef.current!.dispatch({ type: 'select_many', ids: ['sec_dash01'] }));
        await user.keyboard('{Meta>}c{/Meta}');
        await user.keyboard('{Meta>}x{/Meta}');
        expect(getClipboard()).toBe(before);
        expect(onCommit).not.toHaveBeenCalled();
        expect([...ctxRef.current!.selectedNodeIds]).toEqual(['sec_dash01']);
    });

    it('empties the copy buffer when the editor unmounts', () => {
        const { unmount } = setup();
        setClipboard({ kind: 'appstudio/nodes', version: 1, nodes: [{ id: 'x', type: 'divider' }] as never });
        expect(hasClipboard()).toBe(true);
        unmount();
        expect(hasClipboard()).toBe(false);
    });
});
