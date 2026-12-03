import { render, screen, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import DeckSlidesCard from './DeckSlidesCard';
import { countSlides } from './deckSlides';

/**
 * A deck the chat built shows its slides in the card, read from its copy in Documents with the person's own
 * access, only once the card is near the screen or someone reaches for it.
 */
const slides = (n: number) => `<!DOCTYPE html><html><head><title>t</title></head><body><div class="deck-viewer">${
    Array.from({ length: n }, (_, i) => `<div class="deck-frame" tabindex="0" data-slide="${i + 1}"><section class="slide">S${i + 1}</section></div>`).join('')
}<div class="deck-count">${n} slides</div></div></body></html>`;

const file = { kind: 'presentation', name: 'History.pptx', slideCount: 9, size: 2_700_000, url: '/api/storage/file/u/p/h.pptx', documentId: 'doc-1' };

beforeEach(() => cleanup());
afterEach(() => vi.unstubAllGlobals());

describe('the slides of a deck in its card', () => {
    it('counts the slides of the viewer page, the cover included', () => {
        expect(countSlides(slides(10))).toBe(10);
        expect(countSlides('<html><body>nothing</body></html>')).toBe(0);
    });

    it('asks for nothing until the card is reached for, shows a quiet placeholder, then the first slide', async () => {
        const user = userEvent.setup();
        const loadHtml = vi.fn().mockResolvedValue(slides(10));
        render(<DeckSlidesCard file={file} loadHtml={loadHtml} />);
        expect(loadHtml).not.toHaveBeenCalled();
        expect(screen.getByTestId('deck-skeleton')).toBeInTheDocument();
        expect(screen.getByTitle('History.pptx')).toBeInTheDocument();
        await user.tab();
        expect(loadHtml).toHaveBeenCalledWith('doc-1', expect.anything());
        expect(await screen.findByText('1 / 10')).toBeInTheDocument();
        const frame = screen.getByTestId('deck-stage').querySelector('iframe') as HTMLIFrameElement;
        expect(frame.getAttribute('title')).toBe('History.pptx');
        expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
        expect(frame.getAttribute('srcdoc')).toContain('data-slide="10"');
        expect(screen.getByTestId('generated-file-open')).toBeInTheDocument();
        expect(screen.getByText('Download').closest('a')!.getAttribute('href')).toMatch(/\/api\/studio-documents\/doc-1\/chat-file\?/);
    });

    it('loads on its own once the card scrolls near the screen', async () => {
        const seen: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
        vi.stubGlobal('IntersectionObserver', class {
            constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) { seen.push(cb); }
            observe() {}
            disconnect() {}
        });
        const loadHtml = vi.fn().mockResolvedValue(slides(3));
        render(<DeckSlidesCard file={file} loadHtml={loadHtml} />);
        expect(loadHtml).not.toHaveBeenCalled();
        act(() => seen[0]([{ isIntersecting: true }]));
        expect(await screen.findByText('1 / 3')).toBeInTheDocument();
    });

    it('steps through the slides with the arrows and the keyboard, and stops at the ends', async () => {
        const user = userEvent.setup();
        render(<DeckSlidesCard file={file} loadHtml={vi.fn().mockResolvedValue(slides(10))} />);
        await user.tab();
        await screen.findByText('1 / 10');
        expect(screen.getByRole('button', { name: 'Previous slide' })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Next slide' }));
        expect(screen.getByText('2 / 10')).toBeInTheDocument();
        expect(screen.getByTestId('deck-stage').getAttribute('data-slide-index')).toBe('1');
        // The focus is on the Next button, inside the card: the keys step on.
        await user.keyboard('{ArrowRight}');
        expect(screen.getByText('3 / 10')).toBeInTheDocument();
        await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}');
        expect(screen.getByText('1 / 10')).toBeInTheDocument();
        await user.keyboard('{End}');
        expect(screen.getByText('10 / 10')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Next slide' })).toBeDisabled();
    });

    it('a click on the slide opens the deck the way Open does; the arrows only step', async () => {
        const user = userEvent.setup();
        const asked: unknown[] = [];
        const claim = (e: Event) => { asked.push((e as CustomEvent).detail); e.preventDefault(); };
        window.addEventListener('beeflow:open-document-side', claim);
        try {
            render(<DeckSlidesCard file={file} loadHtml={vi.fn().mockResolvedValue(slides(4))} />);
            await user.tab();
            await screen.findByText('1 / 4');
            await user.click(screen.getByRole('button', { name: 'Next slide' }));
            expect(screen.getByText('2 / 4')).toBeInTheDocument();
            expect(asked).toEqual([]);
            const preview = screen.getByTestId('deck-card-preview');
            expect(preview).toHaveAccessibleName('Open History.pptx beside the chat');
            expect(preview.className).toContain('cursor-pointer');
            await user.click(preview);
            expect(asked).toEqual([{ id: 'doc-1', href: '/app/studio/documents/doc-1' }]);
            await user.click(screen.getByTestId('generated-file-open'));
            expect(asked[1]).toEqual(asked[0]);
        } finally {
            window.removeEventListener('beeflow:open-document-side', claim);
        }
    });

    it('a deck that is a version of a file line opens that version beside the chat, also with Enter on the slide', async () => {
        const user = userEvent.setup();
        const asked: unknown[] = [];
        const claim = (e: Event) => { asked.push((e as CustomEvent).detail); e.preventDefault(); };
        window.addEventListener('beeflow:open-file-side', claim);
        try {
            const version = { ...file, officeOf: { name: 'History.pptx', version: 3 } };
            render(<DeckSlidesCard file={version} loadHtml={vi.fn().mockResolvedValue(slides(2))} />);
            await user.tab();
            await screen.findByText('1 / 2');
            screen.getByTestId('deck-card-preview').focus();
            await user.keyboard('{Enter}');
            expect(asked).toEqual([{ name: 'History.pptx', version: 3 }]);
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        } finally {
            window.removeEventListener('beeflow:open-file-side', claim);
        }
    });

    it('a deck that cannot be read (gone, no access) is the plain card again, without an error', async () => {
        const user = userEvent.setup();
        const loadHtml = vi.fn().mockRejectedValue(Object.assign(new Error('HTTP 404'), { status: 404 }));
        render(<DeckSlidesCard file={file} loadHtml={loadHtml} />);
        await user.tab();
        await vi.waitFor(() => expect(screen.queryByTestId('deck-card')).not.toBeInTheDocument());
        expect(screen.getByTitle('History.pptx')).toBeInTheDocument();
        expect(screen.getByText('Download')).toBeInTheDocument();
        expect(screen.queryByText(/404|error|could not/i)).not.toBeInTheDocument();
    });

    it('a deck without a copy in Documents (an incognito chat) is the plain card, and nothing is asked', () => {
        const loadHtml = vi.fn();
        const { documentId: _none, ...incognito } = file;
        render(<DeckSlidesCard file={incognito} loadHtml={loadHtml} />);
        expect(screen.queryByTestId('deck-card')).not.toBeInTheDocument();
        expect(screen.getByTitle('History.pptx')).toBeInTheDocument();
        expect(loadHtml).not.toHaveBeenCalled();
    });
});
