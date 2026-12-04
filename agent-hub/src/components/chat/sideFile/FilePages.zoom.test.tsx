import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FilePages from './FilePages';
import type { HitMap, SelectedItem } from './fileSelection';
import type { PdfDocHandle } from '@/components/shared/pdf/pdfTypes';

/**
 * Zooming the pages in a narrow panel (a phone): "+" and "−" buttons zoom without a pinch, and a double click (or
 * double tap) zooms and leaves the selection as it was before the first click, instead of selecting a line.
 */
const engine = vi.fn(async (): Promise<PdfDocHandle> => ({
    numPages: 1,
    getPage: async () => ({ width: 600, height: 800, render: () => ({ promise: Promise.resolve(), cancel: () => {} }) }),
    destroy: () => {},
}));

const MAP: HitMap = {
    selectable: true,
    pages: [{
        page: 1, slide: 1, hidden: false, aspect: 1.7778,
        objects: [
            { ref: 's1/bg', kind: 'background', role: 'background', label: 'bg', box: [0, 0, 1, 1], z: 0 },
            { ref: 's1/2', kind: 'text', role: 'title', label: 'Title', box: [0, 0, 1, 1], z: 1 },
        ],
    }],
};

let width = 360;
const io = globalThis.IntersectionObserver;
beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    globalThis.IntersectionObserver = class {
        constructor(private readonly cb: IntersectionObserverCallback) {}
        observe() { this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
        unobserve() {}
        disconnect() {}
        takeRecords() { return []; }
    } as unknown as typeof IntersectionObserver;
});
afterEach(() => { vi.restoreAllMocks(); globalThis.IntersectionObserver = io; width = 360; });

function renderPages(selected: SelectedItem[] = []) {
    const onSelect = vi.fn();
    render(
        <div className="flex h-[600px] flex-col">
            <FilePages blob={new Blob(['%PDF'])} openPdf={engine} mode="objects" map={MAP} selectable selected={selected} flash={[]}
                onSelect={onSelect} onAsk={vi.fn()} floatingAsk={false} failedView={<p>failed</p>} />
        </div>,
    );
    return { onSelect, pages: screen.getByTestId('file-pages') };
}

describe('FilePages: zoom in a narrow panel', () => {
    it('"+" zooms in and "−" back out; "−" does nothing at the page’s own size', async () => {
        const user = userEvent.setup();
        const { pages } = renderPages();
        const zoomIn = await screen.findByRole('button', { name: 'Zoom in' });
        const zoomOut = screen.getByRole('button', { name: 'Zoom out' });
        expect(zoomOut).toHaveAttribute('aria-disabled', 'true');
        await user.click(zoomIn);
        await waitFor(() => expect(pages).toHaveAttribute('data-zoom', '1.50'));
        await user.click(zoomOut);
        await waitFor(() => expect(pages).not.toHaveAttribute('data-zoom'));
    });

    it('a page\'s number stands at the left, never under the zoom buttons at the right', async () => {
        renderPages();
        await screen.findByRole('button', { name: 'Zoom in' });
        const number = await screen.findByText('1 / 1');
        expect(number).toHaveClass('text-left');
    });

    it('a wide panel has no zoom buttons', async () => {
        width = 900;
        renderPages();
        await waitFor(() => expect(document.querySelector('[data-file-overlay="1"]')).toBeTruthy());
        expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
    });

    it('a double click zooms and puts back the selection from before it', async () => {
        const before: SelectedItem[] = [{ ref: 's1/bg', slide: 1, role: 'slide' }];
        const { onSelect, pages } = renderPages(before);
        await waitFor(() => expect(document.querySelector('[data-file-overlay="1"]')).toBeTruthy());
        await userEvent.setup().dblClick(document.querySelector('[data-file-overlay="1"]') as HTMLElement);
        await waitFor(() => expect(pages).toHaveAttribute('data-zoom', '2.00'));
        expect(onSelect).toHaveBeenLastCalledWith(before);
    });
});
