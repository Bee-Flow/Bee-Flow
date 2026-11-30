import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import JumpToLatest, { isAwayFromEnd, JUMP_THRESHOLD } from './JumpToLatest';

/** A scroller of 400 px showing a 2000 px conversation. */
function scroller(scrollTop: number): HTMLDivElement {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 400 });
    el.scrollTop = scrollTop;
    return el;
}

describe('JumpToLatest', () => {
    it('counts the reader as away only beyond the threshold', () => {
        expect(isAwayFromEnd({ scrollHeight: 2000, clientHeight: 400, scrollTop: 1600 })).toBe(false);
        expect(isAwayFromEnd({ scrollHeight: 2000, clientHeight: 400, scrollTop: 1600 - JUMP_THRESHOLD })).toBe(false);
        expect(isAwayFromEnd({ scrollHeight: 2000, clientHeight: 400, scrollTop: 1600 - JUMP_THRESHOLD - 1 })).toBe(true);
    });

    it('is not there at the end of the conversation, shows after scrolling up, and goes again at the end', () => {
        const containerRef = { current: scroller(1600) };
        render(<JumpToLatest containerRef={containerRef} endRef={createRef<HTMLDivElement>()} />);
        expect(screen.queryByTestId('jump-to-latest')).toBeNull();

        act(() => { containerRef.current.scrollTop = 600; containerRef.current.dispatchEvent(new Event('scroll')); });
        expect(screen.getByRole('button', { name: 'Go to the latest message' })).toBeTruthy();

        act(() => { containerRef.current.scrollTop = 1600; containerRef.current.dispatchEvent(new Event('scroll')); });
        expect(screen.queryByTestId('jump-to-latest')).toBeNull();
    });

    it('scrolls the end marker into view', async () => {
        const end = document.createElement('div');
        end.scrollIntoView = vi.fn();
        render(<JumpToLatest containerRef={{ current: scroller(0) }} endRef={{ current: end }} />);
        await userEvent.click(screen.getByTestId('jump-to-latest'));
        expect(end.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'end' });
    });
});
