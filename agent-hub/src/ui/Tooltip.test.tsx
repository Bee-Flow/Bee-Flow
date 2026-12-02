import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tooltip } from './Tooltip';

describe('ui/Tooltip', () => {
    it('appears on keyboard focus, describes its trigger and goes away on Escape', async () => {
        const user = userEvent.setup();
        render(<Tooltip content="Shared with 4 people"><button type="button">Share</button></Tooltip>);

        await user.tab();
        const tip = screen.getByRole('tooltip');
        expect(tip).toHaveTextContent('Shared with 4 people');
        expect(screen.getByRole('button', { name: 'Share' })).toHaveAttribute('aria-describedby', tip.id);

        await user.keyboard('{Escape}');
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('does not describe a trigger whose name already says the same', async () => {
        const user = userEvent.setup();
        render(<Tooltip content="Close" describes={false}><button type="button" aria-label="Close">x</button></Tooltip>);
        await user.tab();
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Close' })).not.toHaveAttribute('aria-describedby');
    });

    it('says nothing when something else (a drawer, a dialog) put the focus on its trigger', () => {
        render(<Tooltip content="Close"><button type="button">x</button></Tooltip>);
        const original = Element.prototype.matches;
        const matches = vi.spyOn(Element.prototype, 'matches').mockImplementation(function matchesNoRing(this: Element, selector: string) {
            return selector === ':focus-visible' ? false : original.call(this, selector);
        });
        act(() => screen.getByRole('button').focus());
        matches.mockRestore();
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    describe('at the edge of the window', () => {
        const place = (rect: Partial<DOMRect>) => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rectOf(this: HTMLElement) {
            return (this.getAttribute('role') === 'tooltip'
                ? { top: 40, bottom: 60, left: 100, right: 160, width: 60, height: 20, x: 100, y: 40, toJSON: () => ({}), ...rect }
                : new DOMRect()) as DOMRect;
        });

        it('opens below its trigger when there is no room above', async () => {
            const spy = place({ top: -12, bottom: 8 });
            const user = userEvent.setup();
            render(<Tooltip content="Close"><button type="button">x</button></Tooltip>);
            await user.tab();
            expect(screen.getByRole('tooltip').className).toContain('top-full');
            expect(screen.getByRole('tooltip').className).not.toContain('bottom-full');
            spy.mockRestore();
        });

        it('stays above when there is room', async () => {
            const spy = place({});
            const user = userEvent.setup();
            render(<Tooltip content="Close"><button type="button">x</button></Tooltip>);
            await user.tab();
            expect(screen.getByRole('tooltip').className).toContain('bottom-full');
            spy.mockRestore();
        });

        it('slides back inside when it would leave the window on the right', async () => {
            const spy = place({ left: window.innerWidth - 20, right: window.innerWidth + 40 });
            const user = userEvent.setup();
            render(<Tooltip content="Close"><button type="button">x</button></Tooltip>);
            await user.tab();
            expect(screen.getByRole('tooltip').style.translate).toBe('calc(-50% + -48px) 0');
            spy.mockRestore();
        });
    });
});
