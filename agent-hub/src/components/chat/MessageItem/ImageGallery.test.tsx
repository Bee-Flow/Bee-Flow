import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GeneratedImages } from './GeneratedMedia';
import { GeneratedMediaBlock } from './MessageBody';
import type { ChatMessage } from './messageTypes';

const images = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `/api/storage/file/u/img/p${i}.png`, filename: `picture-${i + 1}.png`, mimeType: 'image/png' }));
const message = (extra: Record<string, unknown>) => ({ id: 'a', role: 'assistant', content: '', ...extra }) as unknown as ChatMessage;

describe('the images of one answer', () => {
    beforeEach(() => cleanup());

    it('one image is shown large, and a click hands it to the chat lightbox as before', async () => {
        const user = userEvent.setup();
        const open = vi.fn();
        render(<GeneratedImages msg={message({ images: images(1) })} setLightboxImage={open} />);
        await user.click(screen.getByRole('img', { name: 'picture-1.png' }));
        expect(open).toHaveBeenCalledWith(expect.stringMatching(/\/api\/storage\/file\/u\/img\/p0\.png$/));
        expect(screen.queryByTestId('image-gallery')).not.toBeInTheDocument();
    });

    it('three images are three equal tiles, each a button that says which image it opens', () => {
        render(<GeneratedImages msg={message({ images: images(3) })} setLightboxImage={vi.fn()} />);
        const gallery = screen.getByTestId('image-gallery');
        expect(gallery.getAttribute('data-layout')).toBe('grid');
        expect(within(gallery).getAllByRole('button')).toHaveLength(3);
        expect(within(gallery).getByRole('button', { name: 'Open picture-2.png' })).toBeInTheDocument();
    });

    it('ten images are five thumbnails, a "+5" tile and the count, not a wall', () => {
        render(<GeneratedImages msg={message({ images: images(10) })} setLightboxImage={vi.fn()} />);
        const gallery = screen.getByTestId('image-gallery');
        expect(gallery.getAttribute('data-layout')).toBe('strip');
        expect(within(gallery).getAllByRole('img')).toHaveLength(5);
        expect(within(gallery).getByRole('button', { name: 'Show all 10 images' }).textContent).toContain('+5');
        expect(screen.getByText('10 images')).toBeInTheDocument();
    });

    it('the viewer steps through all ten images, with the name and a download of each, and closes on Escape', async () => {
        const user = userEvent.setup();
        render(<GeneratedImages msg={message({ images: images(10) })} setLightboxImage={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: 'Open picture-5.png' }));
        const viewer = screen.getByRole('dialog');
        expect(within(viewer).getByText('5 / 10')).toBeInTheDocument();
        expect(within(viewer).getByText('picture-5.png')).toBeInTheDocument();
        await user.click(within(viewer).getByRole('button', { name: 'Next image' }));
        expect(within(viewer).getByText('6 / 10')).toBeInTheDocument();
        await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
        expect(within(viewer).getByText('10 / 10')).toBeInTheDocument();
        const download = within(viewer).getByRole('link', { name: /Download/ });
        expect(download.getAttribute('download')).toBe('picture-10.png');
        await user.keyboard('{ArrowRight}');
        expect(within(viewer).getByText('1 / 10')).toBeInTheDocument();
        await user.keyboard('{ArrowLeft}');
        expect(within(viewer).getByText('10 / 10')).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('the "+5" tile opens the viewer at the first image it stands for', async () => {
        const user = userEvent.setup();
        render(<GeneratedImages msg={message({ images: images(10) })} setLightboxImage={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: 'Show all 10 images' }));
        expect(within(screen.getByRole('dialog')).getByText('6 / 10')).toBeInTheDocument();
    });
});

describe('images that went into a deck the same answer built', () => {
    beforeEach(() => cleanup());

    it('the deck card comes first, the images after it folded under "Images used (10)", and they open on a click', async () => {
        const user = userEvent.setup();
        render(<GeneratedMediaBlock setLightboxImage={vi.fn()} msg={message({
            images: images(10),
            files: [{ kind: 'presentation', name: 'History.pptx', slideCount: 9, url: '/api/storage/file/u/p/h.pptx' }],
        })} />);
        const card = screen.getByTitle('History.pptx');
        const fold = screen.getByRole('button', { name: /Images used \(10\)/ });
        expect(card.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(fold.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByTestId('image-gallery')).not.toBeInTheDocument();
        await user.click(fold);
        expect(fold.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByTestId('image-gallery').getAttribute('data-layout')).toBe('strip');
    });

    it('without a file card the images are the answer and come first, unfolded', () => {
        render(<GeneratedMediaBlock setLightboxImage={vi.fn()} msg={message({ images: images(3) })} />);
        expect(screen.getByTestId('image-gallery')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Images used/ })).not.toBeInTheDocument();
    });

    it('the viewer draws a picture on a solid neutral ground, so a transparent one is not see-through, and its caption on a dark band', async () => {
        const user = userEvent.setup();
        render(<GeneratedImages msg={message({ images: images(3) })} setLightboxImage={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: 'Open picture-1.png' }));
        const viewer = screen.getByRole('dialog');
        expect(within(viewer).getByRole('img', { name: 'picture-1.png' }).className).toContain('bg-[var(--ui-bg-subtle)]');
        expect(within(viewer).getByText('picture-1.png').parentElement?.className).toMatch(/bg-black\/\d+/);
    });
});
