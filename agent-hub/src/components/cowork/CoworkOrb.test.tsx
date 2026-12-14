import { render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import CoworkOrb from './CoworkOrb';
import { drawOrbFrame } from './coworkOrbFrame';

vi.mock('./coworkOrbFrame', () => ({ drawOrbFrame: vi.fn() }));
vi.mock('@/hooks/useReducedMotion', () => ({ useReducedMotion: vi.fn(() => false) }));

afterEach(() => {
    vi.mocked(useReducedMotion).mockReturnValue(false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

function animation() {
    vi.stubGlobal('CanvasRenderingContext2D', class {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ canvas: document.createElement('canvas') } as CanvasRenderingContext2D);
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++id, cb); return id; });
    vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key));
    const frame = (now: number) => {
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach(cb => cb(now));
    };
    return { frames, frame, lastTime: () => vi.mocked(drawOrbFrame).mock.lastCall![2].time };
}

it('paints once at rest, caps active drawing and settles even when a step takes minutes', () => {
    const { frame, frames, lastTime } = animation();
    const { rerender, unmount, container } = render(<CoworkOrb tone="rest" />);
    expect(container.querySelector('[data-mark]')).toBeNull();
    expect(drawOrbFrame).toHaveBeenCalled();
    expect(frames.size).toBe(0);
    rerender(<CoworkOrb activity="Preparing" />);
    frame(0); frame(16);
    expect(lastTime()).toBe(0);
    frame(50);
    expect(lastTime()).toBeCloseTo(.48 * .65 * .05, 6);
    expect(vi.mocked(drawOrbFrame).mock.lastCall![4]).toMatchObject({ version: 0, themeColors: true, tempo: .65 });
    const scheduled = [...frames.keys()];
    rerender(<CoworkOrb tone="executing" activity="Reading" />);
    expect([...frames.keys()]).toEqual(scheduled);
    for (let ms = 100; ms <= 3600; ms += 50) frame(ms);
    expect(frames.size).toBe(0);
    rerender(<CoworkOrb tone="executing" activity="Writing" />);
    expect(frames.size).toBe(1);
    const finished = lastTime();
    rerender(<CoworkOrb tone="rest" />);
    expect(container.querySelector('[data-mark]')).toBeNull();
    expect(lastTime()).toBe(finished);
    expect(frames.size).toBe(0);
    rerender(<CoworkOrb tone="executing" />);
    unmount();
    expect(frames.size).toBe(0);
});

it('does not replay the same step on each poll or prolong motion on a slow device', () => {
    const { frame, frames } = animation();
    const orb = (id: string) => <CoworkOrb tone="executing" work={{ flow: [{ id, kind: 'fixed' }], focus: 0 }} />;
    const { rerender } = render(orb('calendar'));
    frame(0);
    frame(3_300);
    expect(frames.size).toBe(0);
    rerender(orb('calendar'));
    expect(frames.size).toBe(0);
    rerender(orb('notes'));
    expect(frames.size).toBe(1);
});

it('cancels immediately on reduced motion and still paints the next step', () => {
    const { frames } = animation();
    const { rerender } = render(<CoworkOrb />);
    expect(frames.size).toBe(1);
    vi.mocked(useReducedMotion).mockReturnValue(true);
    rerender(<CoworkOrb tone="executing" />);
    expect(frames.size).toBe(0);
    vi.mocked(drawOrbFrame).mockClear();
    rerender(<CoworkOrb tone="repair" />);
    expect(drawOrbFrame).toHaveBeenCalled();
    expect(frames.size).toBe(0);
});

it('stays still off screen and does not replay skipped motion on return', () => {
    const { frames } = animation();
    let intersect: (entries: { isIntersecting: boolean }[]) => void;
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
        constructor(cb: typeof intersect) { intersect = cb; }
        observe() {}
        disconnect = disconnect;
    });
    const { rerender, unmount } = render(<CoworkOrb />);
    intersect!([{ isIntersecting: false }]);
    rerender(<CoworkOrb tone="executing" />);
    expect(frames.size).toBe(0);
    vi.mocked(drawOrbFrame).mockClear();
    intersect!([{ isIntersecting: true }]);
    expect(drawOrbFrame).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
    unmount();
    expect(disconnect).toHaveBeenCalled();
});
