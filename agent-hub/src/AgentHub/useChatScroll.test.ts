import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import useChatScroll from './useChatScroll';

/**
 * The message list follows a streaming answer while the reader is at the
 * bottom, whatever makes the content grow (a new message, a chunk, markdown
 * that lands a beat later, a code block folding), and stops following the
 * moment the reader scrolls up. jsdom has no layout: the scroller's geometry is
 * stubbed and the ResizeObserver is a hand-driven fake.
 */

let resizeCallbacks: Array<() => void> = [];

class FakeResizeObserver {
    private cb: () => void;
    constructor(cb: () => void) { this.cb = cb; }
    observe() { if (!resizeCallbacks.includes(this.cb)) resizeCallbacks.push(this.cb); }
    disconnect() { resizeCallbacks = resizeCallbacks.filter(c => c !== this.cb); }
    unobserve() {}
}

function scroller(initialHeight: number, clientHeight = 500) {
    const el = document.createElement('div');
    el.appendChild(document.createElement('div'));
    let top = 0;
    let height = initialHeight;
    Object.defineProperty(el, 'scrollTop', {
        get: () => top,
        set: (v: number) => { top = Math.max(0, Math.min(v, height - clientHeight)); },
        configurable: true,
    });
    Object.defineProperty(el, 'scrollHeight', { get: () => height, configurable: true });
    Object.defineProperty(el, 'clientHeight', { get: () => clientHeight, configurable: true });
    return {
        el,
        bottom: () => height - clientHeight,
        grow(to: number) { height = to; resizeCallbacks.forEach(cb => cb()); },
        userScrollTo(v: number) { top = v; el.dispatchEvent(new Event('scroll')); },
    };
}

type Msg = { id: string; isStreaming?: boolean };

describe('useChatScroll', () => {
    beforeEach(() => {
        resizeCallbacks = [];
        vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    function mount(s: ReturnType<typeof scroller>, messages: Msg[]) {
        const hook = renderHook(({ msgs }: { msgs: Msg[] }) => useChatScroll(msgs), { initialProps: { msgs: [] as Msg[] } });
        hook.result.current.messagesContainerRef.current = s.el;
        hook.rerender({ msgs: messages });
        return hook;
    }

    it('follows content that grows after the message state changed (late markdown, a code block)', () => {
        const s = scroller(1000);
        s.userScrollTo(500);
        mount(s, [{ id: 'a', isStreaming: true }]);
        s.grow(1800);
        expect(s.el.scrollTop).toBe(s.bottom());
        s.grow(2600);
        expect(s.el.scrollTop).toBe(s.bottom());
    });

    it('stops following once the reader scrolls up, and picks up again at the bottom', () => {
        const s = scroller(1000);
        s.userScrollTo(500);
        const hook = mount(s, [{ id: 'a', isStreaming: true }]);
        s.userScrollTo(100);
        s.grow(1800);
        hook.rerender({ msgs: [{ id: 'a', isStreaming: true }] });
        expect(s.el.scrollTop).toBe(100);
        s.userScrollTo(s.bottom());
        s.grow(2600);
        expect(s.el.scrollTop).toBe(s.bottom());
    });

    it('jumps to the bottom right after the reader sends, wherever they were', () => {
        const s = scroller(3000);
        s.userScrollTo(0);
        const hook = mount(s, [{ id: 'a' }]);
        expect(s.el.scrollTop).toBe(0);
        hook.result.current.shouldForceScrollRef.current = true;
        hook.rerender({ msgs: [{ id: 'a' }, { id: 'b' }] });
        expect(s.el.scrollTop).toBe(s.bottom());
        s.grow(3600);
        expect(s.el.scrollTop).toBe(s.bottom());
    });

    it('never scrolls the page around the list', () => {
        const s = scroller(1000);
        const spy = vi.fn();
        s.el.scrollIntoView = spy;
        mount(s, [{ id: 'a' }]);
        s.grow(1500);
        expect(spy).not.toHaveBeenCalled();
    });
});
