import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import SideFileView, { type SideFileViewProps } from './SideFileView';
import type { HitMap } from './fileSelection';
import type { PdfDocHandle } from '@/components/shared/pdf/pdfTypes';

/**
 * The file panel's screen, with a stand-in PDF engine: the states before there are pages, the pages with their
 * selection layer (boxes from the hit map), Escape and typing, and an older version (a banner with Restore,
 * selecting off).
 */
const engine = (pages: number) => vi.fn(async (): Promise<PdfDocHandle> => ({
    numPages: pages,
    getPage: async () => ({ width: 960, height: 540, render: () => ({ promise: Promise.resolve(), cancel: () => {} }) }),
    destroy: () => {},
}));

const MAP: HitMap = {
    selectable: true,
    pages: [1, 2].map((n) => ({
        page: n, slide: n, hidden: false, aspect: 1.7778,
        objects: [
            { ref: `s${n}/bg`, kind: 'background', role: 'background', label: `Slide ${n} · background`, box: [0, 0, 1, 1], z: 0 },
            { ref: `s${n}/2`, kind: 'text', role: 'title', label: 'Title', box: [0.1, 0.1, 0.6, 0.2], z: 1 },
        ],
    })),
};

function props(over: Partial<SideFileViewProps> = {}): SideFileViewProps {
    return {
        name: 'Deck.pptx', versions: [1, 2], shown: 2, isLatest: true, shownKey: 'users/u1/d2.pptx',
        preview: { status: 'ready', blob: new Blob(['%PDF']) }, map: MAP, selectable: true, selected: [], flash: [],
        onSelect: vi.fn(), onStep: vi.fn(), onRestore: vi.fn(), restoring: false, restoreFailed: false, onRetry: vi.fn(),
        onClose: vi.fn(), onAsk: vi.fn(), downloadUrl: '/api/storage/file/users/u1/d2.pptx', openPdf: engine(2),
        hintSeen: false, onHintSeen: vi.fn(), ...over,
    };
}

// jsdom lays nothing out: give the scroller a width so pages are drawn.
let restoreWidth: () => void;
beforeAll(() => {
    const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(648);
    restoreWidth = () => spy.mockRestore();
});
afterAll(() => restoreWidth());

const overlay = (slide: number) => document.querySelector(`[data-file-overlay="${slide}"]`) as HTMLElement;
const clickAt = (user: ReturnType<typeof userEvent.setup>, target: HTMLElement, x: number, y: number) =>
    user.pointer({ keys: '[MouseLeft]', target, coords: { clientX: x, clientY: y } });

describe('SideFileView', () => {
    it('says it is preparing, and after ten seconds that it is still preparing', () => {
        vi.useFakeTimers();
        try {
            render(<SideFileView {...props({ preview: { status: 'loading' } })} />);
            expect(screen.getByRole('status')).toHaveTextContent('Preparing the preview…');
            act(() => { vi.advanceTimersByTime(10_000); });
            expect(screen.getByRole('status')).toHaveTextContent('Still preparing…');
        } finally {
            vi.useRealTimers();
        }
    });

    it('a new version on its way: the pages of the previous one stay, with "Updating…", until the new one is open', async () => {
        const page = { width: 960, height: 540, render: () => ({ promise: Promise.resolve(), cancel: () => {} }) };
        let release: (doc: PdfDocHandle) => void = () => {};
        const opens = [
            async (): Promise<PdfDocHandle> => ({ numPages: 2, getPage: async () => page, destroy: () => {} }),
            () => new Promise<PdfDocHandle>((resolve) => { release = resolve; }),
        ];
        const openPdf = vi.fn(() => (opens.shift() as () => Promise<PdfDocHandle>)());
        const first = props({ openPdf });
        const { rerender } = render(<SideFileView {...first} />);
        await waitFor(() => expect(document.querySelectorAll('[data-page-slot]')).toHaveLength(2));
        rerender(<SideFileView {...first} updating />);
        expect(screen.getByTestId('file-updating')).toHaveTextContent('Updating…');
        expect(screen.queryByText('Preparing the preview…')).toBeNull();
        rerender(<SideFileView {...first} preview={{ status: 'ready', blob: new Blob(['%PDF v3']) }} versions={[1, 2, 3]} shown={3} />);
        await waitFor(() => expect(openPdf).toHaveBeenCalledTimes(2));
        expect(document.querySelectorAll('[data-page-slot]')).toHaveLength(2);
        act(() => release({ numPages: 3, getPage: async () => page, destroy: () => {} }));
        await waitFor(() => expect(document.querySelectorAll('[data-page-slot]')).toHaveLength(3));
        expect(screen.queryByTestId('file-updating')).toBeNull();
    });

    it('without a renderer: says so and offers the download; a failure offers Try again', async () => {
        const { unmount } = render(<SideFileView {...props({ preview: { status: 'unavailable' } })} />);
        expect(screen.getByText('No preview for this file here. You can still ask the AI to change it.')).toBeInTheDocument();
        expect(screen.getAllByRole('link', { name: 'Download' }).at(-1)).toHaveAttribute('href', '/api/storage/file/users/u1/d2.pptx');
        unmount();
        const p = props({ preview: { status: 'failed' } });
        render(<SideFileView {...p} />);
        expect(screen.getByText('The preview could not be made.')).toBeInTheDocument();
        await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
        expect(p.onRetry).toHaveBeenCalled();
    });

    it('shows the bar bare: name, the version arrows, Download and close', async () => {
        const p = props();
        render(<SideFileView {...p} />);
        const bar = screen.getByTestId('file-panel-bar');
        expect(bar).toHaveTextContent('Deck.pptx');
        expect(within(bar).getByTestId('file-panel-version')).toHaveTextContent('Version 2');
        expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Previous version', 'Next version', 'Close']);
        await userEvent.setup().click(within(bar).getByRole('button', { name: 'Previous version' }));
        expect(p.onStep).toHaveBeenCalledWith(1);
        expect(screen.getByTestId('file-panel-hint')).toHaveTextContent('Click something in the file to ask about it or have it changed. Shift-click adds more.');
    });

    it('draws every page with its layer; a click selects the object, Shift-click adds, empty space is the slide', async () => {
        const user = userEvent.setup();
        const p = props();
        const { rerender } = render(<SideFileView {...p} />);
        await waitFor(() => expect(overlay(2)).toBeTruthy());
        expect(screen.getByText('1 / 2')).toBeInTheDocument();
        await clickAt(user, overlay(1), 0.3, 0.15);
        expect(p.onSelect).toHaveBeenLastCalledWith([{ ref: 's1/2', slide: 1, role: 'title' }]);

        rerender(<SideFileView {...p} selected={[{ ref: 's1/2', slide: 1, role: 'title' }]} />);
        expect(p.onHintSeen).toHaveBeenCalled();
        await user.keyboard('{Shift>}');
        await clickAt(user, overlay(2), 0.9, 0.9);
        await user.keyboard('{/Shift}');
        expect(p.onSelect).toHaveBeenLastCalledWith([{ ref: 's1/2', slide: 1, role: 'title' }, { ref: 's2/bg', slide: 2, role: 'slide' }]);
        expect(document.querySelector('[data-outline="selected"][data-ref="s1/2"]')).toBeTruthy();
        await user.click(screen.getByTestId('ask-for-change'));
        expect(p.onAsk).toHaveBeenCalled();
    });

    it('a dragged rectangle takes what is inside it', async () => {
        const user = userEvent.setup();
        const p = props();
        render(<SideFileView {...p} />);
        await waitFor(() => expect(overlay(1)).toBeTruthy());
        await user.pointer([
            { keys: '[MouseLeft>]', target: overlay(1), coords: { clientX: 0.05, clientY: 0.05 } },
            { target: overlay(1), coords: { clientX: 0.8, clientY: 0.5 } },
            { keys: '[/MouseLeft]', target: overlay(1), coords: { clientX: 0.8, clientY: 0.5 } },
        ]);
        expect(p.onSelect).toHaveBeenLastCalledWith([{ ref: 's1/2', slide: 1, role: 'title' }]);
    });

    it('Escape clears what is selected; typing goes to the composer', async () => {
        const user = userEvent.setup();
        const p = props({ selected: [{ ref: 's1/2', slide: 1, role: 'title' }] });
        render(<SideFileView {...p} />);
        screen.getByTestId('side-file-panel').focus();
        await user.keyboard('{Escape}');
        expect(p.onSelect).toHaveBeenCalledWith([]);
        await user.keyboard('b');
        expect(p.onAsk).toHaveBeenCalledWith('b');
    });

    it('beside the chat, typing with nothing selected goes to the composer too (about the whole file); in Documents it does not', async () => {
        const user = userEvent.setup();
        const p = props({ selected: [] });
        const { unmount } = render(<SideFileView {...p} />);
        screen.getByTestId('side-file-panel').focus();
        await user.keyboard('z');
        expect(p.onAsk).toHaveBeenCalledWith('z');
        unmount();
        const reader = props({ selected: [], readOnly: true });
        render(<SideFileView {...reader} />);
        screen.getByTestId('side-file-panel').focus();
        await user.keyboard('z');
        expect(reader.onAsk).not.toHaveBeenCalled();
    });

    it('an older version: a banner with Restore, and clicks select nothing', async () => {
        const user = userEvent.setup();
        const p = props({ shown: 1, isLatest: false, selectable: false });
        render(<SideFileView {...p} />);
        expect(screen.getByTestId('file-panel-older')).toHaveTextContent('You are looking at version 1.');
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent('Version 1 of 2');
        await user.click(screen.getByRole('button', { name: 'Restore this version' }));
        expect(p.onRestore).toHaveBeenCalled();
        await waitFor(() => expect(overlay(1)).toBeTruthy());
        await clickAt(user, overlay(1), 0.3, 0.15);
        expect(p.onSelect).not.toHaveBeenCalled();
        expect(screen.queryByTestId('file-panel-hint')).toBeNull();
    });

    it('an older version: Tab goes from the version arrows to Restore, then Download; the pages say pointing is in the newest', async () => {
        const user = userEvent.setup();
        render(<SideFileView {...props({ shown: 1, isLatest: false, selectable: false })} />);
        screen.getByRole('button', { name: 'Next version' }).focus();
        await user.tab();
        expect(screen.getByRole('button', { name: 'Restore this version' })).toHaveFocus();
        await user.tab();
        expect(screen.getByTestId('file-panel-download')).toHaveFocus();
        expect(screen.getByTestId('file-pages')).toHaveAccessibleName('You are looking at an older version: you can point at things in the newest one.');
    });

    it('the newest version: its pages are named as the file’s pages', async () => {
        render(<SideFileView {...props()} />);
        await waitFor(() => expect(screen.getByTestId('file-pages')).toHaveAccessibleName('Pages of Deck.pptx'));
    });

    it('the hint is gone for good after the first selection, also in a workbook’s grid', () => {
        const p = props({ name: 'Book.xlsx', mode: 'grid', grid: <p>grid</p>, map: null });
        const { rerender } = render(<SideFileView {...p} />);
        expect(screen.getByTestId('file-panel-hint')).toBeInTheDocument();
        rerender(<SideFileView {...p} selected={[{ ref: 'Q3!B2', slide: 0, role: 'cells' }]} />);
        expect(p.onHintSeen).toHaveBeenCalled();
    });

    it('on a phone the hint is the short sentence, without Shift-click, and it wraps instead of being cut', () => {
        render(<SideFileView {...props({ fullScreen: true })} />);
        const hint = screen.getByTestId('file-panel-hint');
        expect(hint).toHaveTextContent(/^Click something in the file to ask about it or have it changed\.$/);
        expect(hint.className).not.toContain('truncate');
    });

    it('outlines what the last change touched', async () => {
        render(<SideFileView {...props({ flash: ['s2/2'] })} />);
        await waitFor(() => expect(document.querySelector('[data-outline="flash"][data-ref="s2/2"]')).toBeTruthy());
    });

    it('on a phone: one bar at the bottom instead of the floating button', async () => {
        const p = props({ fullScreen: true, selected: [{ ref: 's1/2', slide: 1, role: 'title' }] });
        render(<SideFileView {...p} />);
        await waitFor(() => expect(overlay(1)).toBeTruthy());
        expect(screen.getAllByTestId('ask-for-change')).toHaveLength(1);
        await userEvent.setup().click(screen.getByRole('button', { name: 'Ask about this' }));
        expect(p.onAsk).toHaveBeenCalled();
    });
});

describe('a file just made and still empty', () => {
    it('says what to do, since there is nothing to type in; a file with content says nothing', () => {
        const { unmount } = render(<SideFileView {...props({ emptyNote: true, versions: [1], shown: 1 })} />);
        expect(screen.getByTestId('file-panel-empty-note')).toHaveTextContent('Say in the chat what Bee should put in it');
        unmount();
        render(<SideFileView {...props()} />);
        expect(screen.queryByTestId('file-panel-empty-note')).toBeNull();
    });
});
