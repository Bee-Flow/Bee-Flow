import { render, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import ViewerPage from './ViewerPage';
import type { PdfDocHandle } from './pdfTypes';

/**
 * The text layer's spans take their size from pdf.js's variables (`--font-height` times `--total-scale-factor`, then
 * `--scale-x`), as pdf.js's own stylesheet does: without them every span is the browser's 16 px and a line's outline
 * covers only part of a heading drawn larger.
 */
const io = globalThis.IntersectionObserver;
beforeAll(() => {
    globalThis.IntersectionObserver = class {
        constructor(private readonly cb: IntersectionObserverCallback) {}
        observe() { this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
        unobserve() {}
        disconnect() {}
        takeRecords() { return []; }
    } as unknown as typeof IntersectionObserver;
});
afterAll(() => { globalThis.IntersectionObserver = io; });

const doc: PdfDocHandle = {
    numPages: 1,
    getPage: async () => ({
        width: 600, height: 800,
        render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
        renderText: (container: HTMLElement) => ({ promise: Promise.resolve(container.appendChild(document.createElement('span'))).then(() => undefined), cancel: () => {} }),
    }),
    destroy: () => {},
};

describe('ViewerPage text layer', () => {
    it('sizes its spans from pdf.js\'s font height, scale and stretch', async () => {
        const { container } = render(<ViewerPage doc={doc} pageNumber={1} width={600} height={800} rotation={0} textLayer root={null} onAspect={vi.fn()} onError={vi.fn()} />);
        await waitFor(() => expect(container.querySelector('[data-pdf-text-layer]')).toBeTruthy());
        const layer = container.querySelector('[data-pdf-text-layer]') as HTMLElement;
        expect(layer.className).toContain('var(--font-height,0px)');
        expect(layer.className).toContain('var(--total-scale-factor,1)');
        expect(layer.className).toContain('scaleX(var(--scale-x');
    });
});
