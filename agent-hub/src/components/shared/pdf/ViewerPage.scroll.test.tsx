import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ViewerPage from './ViewerPage';
import type { PdfDocHandle, RenderJob } from './pdfTypes';

/**
 * Scrolling through a document: a page seen before is drawn from memory, never rendered again; only a couple of
 * pages render at once, the ones in view first; a page flung past before its turn is never rendered; the text
 * layer is built for a page in view and kept while the page stays near it.
 */

interface FakeObserver { cb: IntersectionObserverCallback; near: boolean; targets: Set<Element> }
let observers: FakeObserver[] = [];
const io = globalThis.IntersectionObserver;
beforeEach(() => {
    observers = [];
    globalThis.IntersectionObserver = class {
        private readonly me: FakeObserver;
        constructor(cb: IntersectionObserverCallback, options?: IntersectionObserverInit) {
            // The observer with a margin around the view is the "near" one; the other watches the view itself.
            const margin = options?.rootMargin ?? '0px';
            this.me = { cb, near: margin !== '0px' && margin !== '0px 0px', targets: new Set() };
            observers.push(this.me);
        }
        observe(el: Element) { this.me.targets.add(el); }
        unobserve(el: Element) { this.me.targets.delete(el); }
        disconnect() { observers = observers.filter((o) => o !== this.me); }
        takeRecords() { return []; }
    } as unknown as typeof IntersectionObserver;
});
afterEach(() => { globalThis.IntersectionObserver = io; });

function pageBox(container: HTMLElement, n: number): Element {
    return container.querySelector(`[data-pdf-viewer-page="${n}"]`) as Element;
}

/** The page box `n` comes within the margin around the view (`near`) or into the view itself. */
function scroll(container: HTMLElement, n: number, where: { near?: boolean; inView?: boolean }) {
    const box = pageBox(container, n);
    act(() => {
        for (const o of [...observers]) {
            if (!o.targets.has(box)) continue;
            const isIntersecting = o.near ? where.near : where.inView;
            if (isIntersecting === undefined) continue;
            o.cb([{ isIntersecting, target: box } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
        }
    });
}

/** A document whose renders finish when the test says so (or at once with `instant`). */
function fakeDoc(numPages: number, { instant = false } = {}) {
    const renders = vi.fn<(n: number, cssWidth: number) => void>();
    const texts = vi.fn<(n: number) => void>();
    const finishers: Array<() => void> = [];
    const doc: PdfDocHandle = {
        numPages,
        getPage: async (n: number) => ({
            width: 600, height: 800,
            render: (canvas: HTMLCanvasElement, opts: { cssWidth: number }): RenderJob => {
                renders(n, opts.cssWidth);
                canvas.width = 120;
                canvas.height = 160;
                if (instant) return { promise: Promise.resolve(), cancel: () => {} };
                let finish: () => void = () => {};
                const promise = new Promise<void>((resolve) => { finish = resolve; });
                finishers.push(finish);
                return { promise, cancel: () => {} };
            },
            renderText: (container: HTMLElement): RenderJob => {
                texts(n);
                container.appendChild(document.createElement('span'));
                return { promise: Promise.resolve(), cancel: () => {} };
            },
        }),
        destroy: () => {},
    };
    return { doc, renders, texts, finishAll: () => act(() => { finishers.splice(0).forEach((f) => f()); }) };
}

function Pages({ doc, count, width = 600, textLayer = false }: { doc: PdfDocHandle; count: number; width?: number; textLayer?: boolean }) {
    return (
        <div>
            {Array.from({ length: count }, (_, i) => (
                <ViewerPage key={i} doc={doc} pageNumber={i + 1} width={width} height={800} rotation={0} textLayer={textLayer}
                    root={null} onAspect={vi.fn()} onError={vi.fn()} />
            ))}
        </div>
    );
}

describe('ViewerPage while scrolling', () => {
    it('draws a page it rendered before from memory when it comes back, without rendering it again', async () => {
        const { doc, renders } = fakeDoc(1, { instant: true });
        const { container } = render(<Pages doc={doc} count={1} />);
        scroll(container, 1, { near: true, inView: true });
        await waitFor(() => expect(renders).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(container.querySelector('canvas')?.width).toBe(120));
        scroll(container, 1, { near: false, inView: false });
        expect(container.querySelector('canvas')).toBeNull();
        scroll(container, 1, { near: true, inView: true });
        // Drawn at once, from memory: the canvas has the rendered page's size before anything else happens.
        expect(container.querySelector('canvas')?.width).toBe(120);
        await new Promise((r) => { setTimeout(r, 120); });
        expect(renders).toHaveBeenCalledTimes(1);
    });

    it('renders no more than two pages at once', async () => {
        const { doc, renders, finishAll } = fakeDoc(5);
        const { container } = render(<Pages doc={doc} count={5} />);
        for (let n = 1; n <= 5; n += 1) scroll(container, n, { near: true });
        await waitFor(() => expect(renders).toHaveBeenCalledTimes(2));
        await new Promise((r) => { setTimeout(r, 120); });
        expect(renders).toHaveBeenCalledTimes(2);
        finishAll();
        await waitFor(() => expect(renders).toHaveBeenCalledTimes(4));
    });

    it('renders the page in view before the pages only near it', async () => {
        const { doc, renders, finishAll } = fakeDoc(4);
        const { container } = render(<Pages doc={doc} count={4} />);
        scroll(container, 1, { near: true });
        scroll(container, 2, { near: true });
        await waitFor(() => expect(renders).toHaveBeenCalledTimes(2));
        scroll(container, 3, { near: true });
        scroll(container, 4, { near: true, inView: true });
        await new Promise((r) => { setTimeout(r, 120); });
        finishAll();
        // Both slots came free at once: page 4 (in view) took the first, page 3 (near, asked earlier) the second.
        await waitFor(() => expect(renders).toHaveBeenCalledTimes(4));
        expect(renders.mock.calls.map((c) => c[0])).toEqual([1, 2, 4, 3]);
    });

    it('never renders a page that was scrolled past before its turn', async () => {
        const { doc, renders, finishAll } = fakeDoc(4);
        const { container } = render(<Pages doc={doc} count={4} />);
        scroll(container, 1, { near: true, inView: true });
        scroll(container, 2, { near: true, inView: true });
        await waitFor(() => expect(renders).toHaveBeenCalledTimes(2));
        scroll(container, 3, { near: true, inView: true });
        await new Promise((r) => { setTimeout(r, 10); });
        scroll(container, 3, { near: false, inView: false });
        scroll(container, 4, { near: true, inView: true });
        await new Promise((r) => { setTimeout(r, 120); });
        finishAll();
        await waitFor(() => expect(renders).toHaveBeenCalledTimes(3));
        await new Promise((r) => { setTimeout(r, 120); });
        expect(renders.mock.calls.map((c) => c[0])).toEqual([1, 2, 4]);
    });

    it('renders once a resize settles, not for every width on the way', async () => {
        const { doc, renders } = fakeDoc(1, { instant: true });
        const { container, rerender } = render(<Pages doc={doc} count={1} width={600} />);
        scroll(container, 1, { near: true, inView: true });
        await waitFor(() => expect(renders).toHaveBeenCalledTimes(1));
        for (const width of [601, 605, 610, 640]) {
            rerender(<Pages doc={doc} count={1} width={width} />);
            await new Promise((r) => { setTimeout(r, 10); });
        }
        await waitFor(() => expect(renders).toHaveBeenCalledTimes(2));
        await new Promise((r) => { setTimeout(r, 300); });
        expect(renders.mock.calls.map((c) => c[1])).toEqual([600, 640]);
    });

    it('builds the text layer only for a page in view, and keeps it while the page stays near', async () => {
        const { doc, texts } = fakeDoc(1, { instant: true });
        const { container } = render(<Pages doc={doc} count={1} textLayer />);
        scroll(container, 1, { near: true, inView: false });
        await new Promise((r) => { setTimeout(r, 120); });
        expect(texts).not.toHaveBeenCalled();
        scroll(container, 1, { inView: true });
        await waitFor(() => expect(texts).toHaveBeenCalledTimes(1));
        scroll(container, 1, { inView: false });
        scroll(container, 1, { inView: true });
        await new Promise((r) => { setTimeout(r, 120); });
        expect(texts).toHaveBeenCalledTimes(1);
        expect(container.querySelector('[data-pdf-text-layer] span')).toBeTruthy();
    });
});
