import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import SideFileView, { type SideFileViewProps } from './SideFileView';
import type { HitMap } from './fileSelection';
import type { PdfDocHandle } from '@/components/shared/pdf/pdfTypes';

/**
 * The file panel beyond a plain click: Word and PDF pages with their text layer (select text or click a line, drag
 * an area on a PDF), the keyboard on a slide (arrows between objects, Enter asks), "Ask about this" outside the
 * selection in fixed readable colours, no native selection from the overlay, the place in the pages kept across
 * versions and a changed object scrolled into view, and no version arrows when there is nothing to show.
 */
const LINES = ['Payment within 30 days', 'Delivery in week 12'];
const engine = (pages: number) => vi.fn(async (): Promise<PdfDocHandle> => ({
    numPages: pages,
    getPage: async () => ({
        width: 600, height: 800,
        render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
        renderText: (container: HTMLElement) => {
            for (const line of LINES) {
                const span = document.createElement('span');
                span.textContent = line;
                container.appendChild(span);
            }
            return { promise: Promise.resolve(), cancel: () => {} };
        },
    }),
    destroy: () => {},
}));

const MAP: HitMap = {
    selectable: true,
    pages: [1, 2].map((n) => ({
        page: n, slide: n, hidden: false, aspect: 1.7778,
        objects: [
            { ref: `s${n}/bg`, kind: 'background', role: 'background', label: 'bg', box: [0, 0, 1, 1], z: 0 },
            { ref: `s${n}/2`, kind: 'text', role: 'title', label: 'Title', box: [0.1, 0.3, 0.6, 0.15], z: 1 },
            { ref: `s${n}/3`, kind: 'text', role: 'body', label: 'Text', box: [0.1, 0.5, 0.6, 0.3], z: 1 },
        ],
    })),
};

function props(over: Partial<SideFileViewProps> = {}): SideFileViewProps {
    return {
        name: 'Deck.pptx', versions: [1, 2], shown: 2, isLatest: true, shownKey: 'users/u1/d2.pptx',
        preview: { status: 'ready', blob: new Blob(['%PDF']) }, map: MAP, selectable: true, selected: [], flash: [],
        onSelect: vi.fn(), onStep: vi.fn(), onRestore: vi.fn(), restoring: false, restoreFailed: false, onRetry: vi.fn(),
        onClose: vi.fn(), onAsk: vi.fn(), downloadUrl: '/api/storage/file/users/u1/d2.pptx', openPdf: engine(2),
        hintSeen: true, onHintSeen: vi.fn(), ...over,
    };
}

// jsdom lays nothing out: give the scroller a width, and say every page is in view so its text layer is drawn.
let restoreWidth: () => void;
const io = globalThis.IntersectionObserver;
beforeAll(() => {
    const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(648);
    restoreWidth = () => spy.mockRestore();
    globalThis.IntersectionObserver = class {
        constructor(private readonly cb: IntersectionObserverCallback) {}
        observe() { this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
        unobserve() {}
        disconnect() {}
        takeRecords() { return []; }
    } as unknown as typeof IntersectionObserver;
});
afterAll(() => { restoreWidth(); globalThis.IntersectionObserver = io; });

const overlay = (slide: number) => document.querySelector(`[data-file-overlay="${slide}"]`) as HTMLElement;
const words = (name = 'Offer.docx', over: Partial<SideFileViewProps> = {}) => props({ name, mode: name.endsWith('.pdf') ? 'pdf' : 'words', map: null, ...over });

describe('SideFileView: Word and PDF pages', () => {
    it('a Word page has its text layer; a click on a line selects it as a quote', async () => {
        const user = userEvent.setup();
        const p = words();
        render(<SideFileView {...p} />);
        await waitFor(() => expect(document.querySelectorAll('[data-pdf-text-layer] span').length).toBeGreaterThan(0));
        expect(screen.getByRole('group', { name: 'Page 1. Select text to ask about it or have it changed.' })).toBeInTheDocument();
        const line = document.querySelector('[data-pdf-viewer-page="2"] [data-pdf-text-layer] span') as HTMLElement;
        await user.pointer({ keys: '[MouseLeft]', target: line });
        expect(p.onSelect).toHaveBeenLastCalledWith([expect.objectContaining({ slide: 2, role: 'quote', quote: 'Payment within 30 days' })]);
        expect(vi.mocked(p.onSelect).mock.lastCall?.[0][0]?.onPage).toBeUndefined();
    });

    it('a PDF page takes a dragged area off the text, and its chips name the page', async () => {
        const user = userEvent.setup();
        const p = words('Offer.pdf');
        render(<SideFileView {...p} />);
        await waitFor(() => expect(document.querySelector('[data-text-page="1"] [data-pdf-text-layer] span')).toBeTruthy());
        const page = document.querySelector('[data-text-page="1"]') as HTMLElement;
        vi.spyOn(page, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
        const layer = page.querySelector('[data-pdf-text-layer]') as HTMLElement;
        await user.pointer([
            { keys: '[MouseLeft>]', target: layer, coords: { clientX: 10, clientY: 20 } },
            { target: layer, coords: { clientX: 50, clientY: 40 } },
            { keys: '[/MouseLeft]', target: layer, coords: { clientX: 50, clientY: 40 } },
        ]);
        expect(p.onSelect).toHaveBeenLastCalledWith([expect.objectContaining({ slide: 1, role: 'area', area: [0.1, 0.2, 0.4, 0.2], onPage: true })]);
    });

    it('Enter on a page with something selected asks for a change', async () => {
        const user = userEvent.setup();
        const p = words('Offer.docx', { selected: [{ ref: 'page:1/quote:x', slide: 1, role: 'quote', quote: 'x', box: [0.1, 0.4, 0.5, 0.05] }] });
        render(<SideFileView {...p} />);
        await waitFor(() => expect(document.querySelector('[data-text-page="1"]')).toBeTruthy());
        (document.querySelector('[data-text-page="1"]') as HTMLElement).focus();
        await user.keyboard('{Enter}');
        expect(p.onAsk).toHaveBeenCalled();
        expect(document.querySelector('[data-outline="quote"]')).toBeTruthy();
    });
});

describe('SideFileView: slides, keyboard and polish', () => {
    it('a slide is a Tab stop: the arrows pick objects in reading order, Shift adds, Enter asks', async () => {
        const user = userEvent.setup();
        const p = props();
        const { rerender } = render(<SideFileView {...p} />);
        await waitFor(() => expect(overlay(1)).toBeTruthy());
        const slide = screen.getByRole('group', { name: 'Slide 1. Arrow keys pick an object, Enter asks about it.' });
        expect(slide).toHaveAttribute('tabindex', '0');
        slide.focus();
        await user.keyboard('{ArrowRight}');
        expect(p.onSelect).toHaveBeenLastCalledWith([{ ref: 's1/2', slide: 1, role: 'title' }]);
        rerender(<SideFileView {...p} selected={[{ ref: 's1/2', slide: 1, role: 'title' }]} />);
        await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
        expect(p.onSelect).toHaveBeenLastCalledWith([{ ref: 's1/2', slide: 1, role: 'title' }, { ref: 's1/3', slide: 1, role: 'body' }]);
        await user.keyboard('{Enter}');
        expect(p.onAsk).toHaveBeenCalled();
    });

    it('"Ask about this" sits above the selected title, in its own colours, not over the text below it', async () => {
        render(<SideFileView {...props({ selected: [{ ref: 's1/2', slide: 1, role: 'title' }] })} />);
        const ask = await screen.findByTestId('ask-for-change');
        expect(ask).toHaveAttribute('data-place', 'above');
        expect(ask.className).toContain('bg-[#ffffff]');
        expect(ask.className).toContain('shadow-[');
        const outline = document.querySelector('[data-outline="selected"][data-ref="s1/2"]') as HTMLElement;
        expect(outline.className).toContain('border-[#1d4ed8]');
        expect(outline.className).toContain('0_0_0_2px_#ffffff');
    });

    it('the selection layer and the page counter are never selected as text; a Shift-click does not select text', async () => {
        render(<SideFileView {...props()} />);
        await waitFor(() => expect(overlay(1)).toBeTruthy());
        expect(overlay(1).className).toContain('select-none');
        expect(screen.getByText('1 / 2').className).toContain('select-none');
        const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, shiftKey: true, button: 0 });
        overlay(1).dispatchEvent(down);
        expect(down.defaultPrevented).toBe(true);
    });

    it('a new version opens at the same page and offset; a changed object out of view is scrolled into view', async () => {
        const scrollTo = vi.fn();
        const into = vi.fn();
        const proto = HTMLElement.prototype as unknown as { scrollTo?: unknown; scrollIntoView?: unknown };
        const before = { scrollTo: proto.scrollTo, scrollIntoView: proto.scrollIntoView };
        proto.scrollTo = scrollTo;
        proto.scrollIntoView = into;
        const offset = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
            return this.dataset.pageSlot === '2' ? 420 : 0;
        });
        try {
            const scroll = { get: () => ({ page: 2, offset: 35 }), set: vi.fn() };
            render(<SideFileView {...props({ scroll, flash: ['s2/3'] })} />);
            await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 455 }));
            await waitFor(() => expect(into).toHaveBeenCalled());
            expect(into.mock.contexts[0]).toHaveAttribute('data-ref', 's2/3');
        } finally {
            offset.mockRestore();
            proto.scrollTo = before.scrollTo;
            proto.scrollIntoView = before.scrollIntoView;
        }
    });

    it('with no preview here the version arrows go, Download stays', () => {
        render(<SideFileView {...props({ preview: { status: 'unavailable' } })} />);
        const bar = screen.getByTestId('file-panel-bar');
        expect(within(bar).queryByRole('button', { name: 'Previous version' })).toBeNull();
        expect(within(bar).getByTestId('file-panel-version')).toHaveTextContent('Version 2');
        expect(within(bar).getByRole('link', { name: 'Download version 2' })).toBeInTheDocument();
    });
});
