import { imageAdded } from './handlers';
import type { TurnImage } from './types';

const turn = () => ({ images: [] as TurnImage[] });

describe('a generated image frame', () => {
    it('keeps where it is stored, how it is referred to and its file name', () => {
        const t = turn();
        imageAdded(t, { data: 'AAAA', mimeType: 'image/jpeg', url: '/api/storage/images/c.jpg', ref: 'asset:1', filename: 'c.jpg' });
        expect(t.images).toEqual([{ data: 'AAAA', mimeType: 'image/jpeg', url: '/api/storage/images/c.jpg', ref: 'asset:1', filename: 'c.jpg' }]);
    });

    it('stays as small as before when the server sends only the picture', () => {
        const t = turn();
        imageAdded(t, { data: 'AAAA' });
        expect(t.images).toEqual([{ data: 'AAAA', mimeType: 'image/png' }]);
    });

    it('draws nothing without the picture itself', () => {
        const t = turn();
        imageAdded(t, { url: '/x.png' });
        expect(t.images).toEqual([]);
    });
});
