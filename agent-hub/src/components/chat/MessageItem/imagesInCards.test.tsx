import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BASIC_CATALOG_ID } from '@shared/a2ui/index.mjs';
import { withoutImagesInCards } from './imagesInCards';
import { GeneratedMediaBlock } from './MessageBody';
import type { ChatMessage } from './messageTypes';

const picture = (n: number) => ({ url: `/api/storage/file/u/img/p${n}.png`, filename: `picture-${n}.png`, mimeType: 'image/png' });

describe('images a card already shows', () => {
    it('leaves out an image whose address a card uses, in any spelling of that address', () => {
        const images = [picture(1), picture(2)];
        expect(withoutImagesInCards(images, ['https://bee.example/api/storage/file/u/img/p1.png?v=2'])).toEqual([picture(2)]);
        expect(withoutImagesInCards(images, ['/API/storage/file/u/img/p2.png'])).toEqual([picture(1)]);
        expect(withoutImagesInCards(images, ['https://cdn.example/other/picture-2.png'])).toEqual([picture(1)]);
    });

    it('keeps every image when no card shows it', () => {
        const images = [picture(1)];
        expect(withoutImagesInCards(images, [])).toBe(images);
        expect(withoutImagesInCards(images, ['/', 'https://bee.example', '/api/storage/file/u/img/p9.png'])).toBe(images);
    });
});

describe('the media under an answer that put its image in a card', () => {
    const card = (url: string) => [
        { version: '1.0', createSurface: { surfaceId: 'trip', catalogId: BASIC_CATALOG_ID } },
        { version: '1.0', updateComponents: { surfaceId: 'trip', components: [{ id: 'root', component: 'Image', url: { '@path': '/header' } }] } },
        { version: '1.0', updateDataModel: { surfaceId: 'trip', path: '/header', value: url } },
    ];
    const message = (extra: Record<string, unknown>) => ({ id: 'a2', role: 'assistant', content: '', ...extra }) as unknown as ChatMessage;

    it('does not show the generated image a second time', () => {
        const msg = message({ images: [picture(1)], a2ui: card('https://bee.example/api/storage/file/u/img/p1.png') });
        render(<GeneratedMediaBlock msg={msg} allMessages={[msg]} setLightboxImage={vi.fn()} />);
        expect(screen.queryByRole('img', { name: 'picture-1.png' })).toBeNull();
    });

    it('shows it when the card holds another picture', () => {
        const msg = message({ images: [picture(1)], a2ui: card('https://bee.example/api/storage/file/u/img/p7.png') });
        render(<GeneratedMediaBlock msg={msg} allMessages={[msg]} setLightboxImage={vi.fn()} />);
        expect(screen.getByRole('img', { name: 'picture-1.png' })).toBeInTheDocument();
    });
});
