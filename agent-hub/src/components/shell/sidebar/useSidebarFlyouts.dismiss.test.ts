import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { useSidebarFlyouts } from './useSidebarFlyouts';
import { partial, stub } from '@/test/mocks';

/* How a panel goes away, and how one panel hands over to the next. The
   browser fires mouseenter BEFORE the mousemove of the same pointer step, so
   the hover has to bring its own point: the trail is one step behind. */

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height });
const anchorAt = (top: number) => ({ getBoundingClientRect: () => rect(20, top, 260, 40) });

let mounted: HTMLElement[] = [];
const mount = (el: HTMLElement) => { document.body.appendChild(el); mounted.push(el); return el; };
const mountPanel = (testid: string, r: ReturnType<typeof rect>) => {
    const el = document.createElement('div');
    el.setAttribute('data-testid', testid);
    el.getBoundingClientRect = () => partial<DOMRect>(r);
    return mount(el);
};
const move = (x: number, y: number) => act(() => {
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
});

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
    mounted.forEach((el) => el.remove());
    mounted = [];
    vi.useRealTimers();
});

const setup = () => renderHook(() => useSidebarFlyouts({ current: null }));
type Anchor = Parameters<ReturnType<typeof useSidebarFlyouts>['hoverFlyout']>[1];

describe('useSidebarFlyouts — hover hand-over', () => {
    it('swaps to Studio when its mouseenter arrives before the mousemove of the same step', () => {
        const { result } = setup();
        // Forms is open; the pointer rests on the Forms row.
        act(() => result.current.hoverFlyout('forms', stub<Anchor>(anchorAt(366))));
        mountPanel('flyout-forms', rect(296, 360, 288, 300));
        move(60, 380);
        move(60, 372);
        // Straight up onto Studio: mouseenter first, with the new point…
        act(() => result.current.hoverFlyout('studio', stub<Anchor>(anchorAt(320)), { x: 60, y: 330 }));
        act(() => vi.advanceTimersByTime(200));
        expect(result.current.flyout?.key).toBe('studio');
    });

    it('keeps checking a swap the pointer is not yet over, instead of dropping it', () => {
        const { result } = setup();
        act(() => result.current.hoverFlyout('forms', stub<Anchor>(anchorAt(366))));
        mountPanel('flyout-forms', rect(296, 360, 288, 300));
        move(60, 380);
        move(60, 372);
        // No point handed over: the trail still says "on Forms".
        act(() => result.current.hoverFlyout('studio', stub<Anchor>(anchorAt(320))));
        expect(result.current.flyout?.key).toBe('forms');
        // The mousemove of the same step lands a moment later.
        move(60, 330);
        act(() => vi.advanceTimersByTime(200));
        expect(result.current.flyout?.key).toBe('studio');
    });
});

describe('useSidebarFlyouts — dismissal', () => {
    it('closes on a press outside the row and its panel', () => {
        const { result } = setup();
        const owner = mount(document.createElement('div'));
        owner.setAttribute('data-flyout-owner', 'studio');
        const inner = document.createElement('button');
        owner.appendChild(inner);
        act(() => result.current.openFlyout('studio', stub<Anchor>(anchorAt(320))));
        act(() => { inner.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
        expect(result.current.flyout?.key).toBe('studio');
        act(() => { document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
        expect(result.current.flyout).toBeNull();
    });

    it('gives focus back to the row when the panel closes with focus inside it', () => {
        const { result } = setup();
        const trigger = mount(document.createElement('button'));
        trigger.setAttribute('data-testid', 'nav-studio');
        const panel = mountPanel('flyout-studio', rect(296, 300, 288, 300));
        const item = document.createElement('button');
        panel.appendChild(item);
        act(() => result.current.openFlyout('studio', trigger));
        item.focus();
        act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
        expect(result.current.flyout).toBeNull();
        expect(document.activeElement).toBe(trigger);
    });
});
