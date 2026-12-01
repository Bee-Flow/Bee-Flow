import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import AnchoredMenu from './AnchoredMenu';

/**
 * The three failure modes BFSF-328 reported, as tests. The clipping half can't
 * be asserted in jsdom (no layout engine, no stylesheet), so we assert the
 * structural fact that makes clipping impossible: the panel is a child of
 * <body>, not of the clipping ancestor.
 */
function Harness({ onClose = () => {}, open = true }) {
    const anchorRef = useRef(null);
    return (
        <div data-testid="clipper" style={{ overflow: 'hidden' }}>
            <div ref={anchorRef}>
                <button type="button">anchor</button>
            </div>
            <AnchoredMenu open={open} onClose={onClose} anchorRef={anchorRef}>
                <button type="button">option one</button>
            </AnchoredMenu>
        </div>
    );
}

describe('AnchoredMenu', () => {
    beforeEach(cleanup);

    it('renders the panel outside the clipping ancestor, in a body portal', () => {
        render(<Harness />);
        const panel = document.querySelector('[data-anchored-menu]');
        expect(panel).toBeTruthy();
        expect(panel!.parentElement).toBe(document.body);
        expect(screen.getByTestId('clipper').contains(panel)).toBe(false);
    });

    it('renders nothing while closed', () => {
        render(<Harness open={false} />);
        expect(document.querySelector('[data-anchored-menu]')).toBeNull();
    });

    it('closes on an outside press but not on a press inside the panel or the anchor', () => {
        const onClose = vi.fn();
        render(<Harness onClose={onClose} />);

        fireEvent.mouseDown(screen.getByText('option one'));
        expect(onClose).not.toHaveBeenCalled();

        fireEvent.mouseDown(screen.getByText('anchor'));
        expect(onClose).not.toHaveBeenCalled();

        fireEvent.mouseDown(document.body);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does NOT close when the press lands on a scrollbar', () => {
        // The old `fixed inset-0` backdrop sat over the modal's scrollbar, so
        // grabbing it both dismissed the menu and never reached the scroller.
        const onClose = vi.fn();
        render(<Harness onClose={onClose} />);
        const outside = document.createElement('div');
        document.body.appendChild(outside);
        // jsdom has no layout, so hand the scroller a real box: 215px wide
        // border box, 200px of content — the last 15px are the gutter.
        Object.defineProperty(outside, 'clientWidth', { value: 200, configurable: true });
        Object.defineProperty(outside, 'clientHeight', { value: 100, configurable: true });
        outside.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 215, bottom: 100, width: 215, height: 100, toJSON: () => ({}) });

        fireEvent.mouseDown(outside, { clientX: 208, clientY: 40 }); // in the vertical scrollbar
        expect(onClose).not.toHaveBeenCalled();

        fireEvent.mouseDown(outside, { clientX: 40, clientY: 40 }); // in the content
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes on Escape unless the caller opts out', () => {
        const onClose = vi.fn();
        const { unmount } = render(<Harness onClose={onClose} />);
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(1);
        unmount();

        function NoEscape() {
            const anchorRef = useRef(null);
            return (
                <div ref={anchorRef}>
                    <AnchoredMenu open onClose={onClose} anchorRef={anchorRef} closeOnEscape={false}>x</AnchoredMenu>
                </div>
            );
        }
        render(<NoEscape />);
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('contains overscroll so a wheel at the end of the list does not scroll the page behind it', () => {
        render(<Harness />);
        const panel = document.querySelector('[data-anchored-menu]');
        expect((panel! as HTMLElement).style.overscrollBehavior).toBe('contain');
        expect((panel! as HTMLElement).style.overflowY).toBe('auto');
        expect((panel! as HTMLElement).style.position).toBe('fixed');
    });

    it('unmounts its listeners when it closes', async () => {
        const onClose = vi.fn();
        function Toggle() {
            const anchorRef = useRef(null);
            const [open, setOpen] = useState(true);
            return (
                <div ref={anchorRef}>
                    <button type="button" onClick={() => setOpen(false)}>hide</button>
                    <AnchoredMenu open={open} onClose={onClose} anchorRef={anchorRef}>x</AnchoredMenu>
                </div>
            );
        }
        render(<Toggle />);
        await userEvent.click(screen.getByText('hide'));
        expect(document.querySelector('[data-anchored-menu]')).toBeNull();
        fireEvent.mouseDown(document.body);
        expect(onClose).not.toHaveBeenCalled();
    });
});

describe('AnchoredMenu: a text field inside a menu', () => {
    beforeEach(cleanup);

    it('leaves Home, End and the side arrows to a text field inside a menu', async () => {
        const user = userEvent.setup();
        function SearchMenu() {
            const anchorRef = useRef(null);
            return (
                <div ref={anchorRef}>
                    <AnchoredMenu open onClose={() => {}} anchorRef={anchorRef} role="menu">
                        <button type="button" role="menuitem">first</button>
                        <input aria-label="Search labels" defaultValue="abc" />
                        <button type="button" role="menuitem">last</button>
                    </AnchoredMenu>
                </div>
            );
        }
        render(<SearchMenu />);
        const search = screen.getByRole('textbox', { name: 'Search labels' });
        await user.click(search);
        await user.keyboard('{End}');
        expect(search).toHaveFocus();
        await user.keyboard('{ArrowLeft}{Home}{ArrowRight}');
        expect(search).toHaveFocus();
        expect((search as HTMLInputElement).selectionStart).toBe(1);
        // Outside the field the menu pattern still holds: End jumps to the last item.
        screen.getByRole('menuitem', { name: 'first' }).focus();
        await user.keyboard('{End}');
        expect(screen.getByRole('menuitem', { name: 'last' })).toHaveFocus();
    });

    it('is as wide as its widest row unless it is given a width, so no label is cut at the minimum', () => {
        function Menu({ width }: { width?: number }) {
            const anchorRef = useRef(null);
            return (
                <div ref={anchorRef}>
                    <AnchoredMenu open onClose={() => {}} anchorRef={anchorRef} align="right" minWidth={200} width={width} role="menu">
                        <button type="button" role="menuitem">Move an existing document here</button>
                    </AnchoredMenu>
                </div>
            );
        }
        const { rerender } = render(<Menu />);
        const panel = () => document.querySelector<HTMLElement>('[data-anchored-menu]')!;
        expect(panel().style.width).toBe('max-content');
        expect(panel().style.minWidth).toBe('200px');
        rerender(<Menu width={300} />);
        expect(panel().style.width).toBe('300px');
    });
});
