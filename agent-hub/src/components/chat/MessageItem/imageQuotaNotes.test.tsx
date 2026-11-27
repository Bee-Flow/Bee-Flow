import { render, screen, cleanup } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import { GeneratedImages } from './GeneratedMedia';
import ImageLimitCard from './ImageLimitCard';
import type { ChatMessage } from './messageTypes';

const noop = () => {};

describe('what is left of the image limit, under the image', () => {
    beforeEach(() => cleanup());

    it('says how many images are left today under the last image', () => {
        const msg = { id: 'a', role: 'assistant', content: '', images: [
            { data: 'AAAA', mimeType: 'image/png' },
            { data: 'BBBB', mimeType: 'image/png', remaining: { window: 'day', limit: 10, left: 7 } },
        ] } as unknown as ChatMessage;
        render(<GeneratedImages msg={msg} setLightboxImage={noop} />);
        expect(screen.getByText('7 of 10 images left today')).toBeInTheDocument();
    });

    it('says nothing when no limit applies', () => {
        const msg = { id: 'a', role: 'assistant', content: '', images: [{ data: 'AAAA', mimeType: 'image/png' }] } as unknown as ChatMessage;
        render(<GeneratedImages msg={msg} setLightboxImage={noop} />);
        expect(screen.queryByText(/images left/)).not.toBeInTheDocument();
    });
});

describe('the card when the image limit is used up', () => {
    beforeEach(() => cleanup());

    it('says when images can be made again and what the organisation allows', () => {
        const resetAt = new Date(Date.now() + 2 * 3600_000).toISOString();
        render(<ImageLimitCard toolResults={[{ name: 'generate_image', result: { error: 'x', limitReached: { window: 'day', limit: 5, resetAt } } }]} />);
        expect(screen.getByText('No images left for now')).toBeInTheDocument();
        expect(screen.getByText(/You can create images again from /)).toBeInTheDocument();
        expect(screen.getByText('Your organisation allows 5 images per 24 hours.')).toBeInTheDocument();
    });

    it('without a reset time it says "later"', () => {
        render(<ImageLimitCard toolResults={[{ name: 'generate_image', result: { limitReached: { window: 'hour', limit: 2, resetAt: null } } }]} />);
        expect(screen.getByText('You can create images again later.')).toBeInTheDocument();
    });

    it('shows nothing for other tools or a successful image', () => {
        const { container } = render(<ImageLimitCard toolResults={[{ name: 'generate_image', result: { success: true } }, { name: 'web_search', result: {} }]} />);
        expect(container).toBeEmptyDOMElement();
    });
});
