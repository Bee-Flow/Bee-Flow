import { describe, expect, it, vi } from 'vitest';

import { fitImage, type ImageCodec } from './fitImage';

const MAX = 300 * 1024;
const bytes = (n: number, type: string) => new Blob([new Uint8Array(n)], { type });

/** A codec whose output size follows the pixel count, like a real encoder. */
function fakeCodec(bytesPerPixel: number, supportsWebp = true): ImageCodec & { calls: Array<{ width: number; type: string }> } {
    const calls: Array<{ width: number; type: string }> = [];
    return {
        calls,
        decode: async () => ({ width: 4000, height: 3000, source: {} as CanvasImageSource, close: vi.fn() }),
        encode: async (_img, width, height, type) => {
            calls.push({ width, type });
            const out = type === 'image/webp' && !supportsWebp ? 'image/png' : type;
            return bytes(Math.round(width * height * bytesPerPixel), out);
        },
    };
}

describe('fitImage', () => {
    it('keeps a small picture as it is', async () => {
        const codec = fakeCodec(1);
        const out = await fitImage(new File([bytes(1024, 'image/png')], 'small.png', { type: 'image/png' }), MAX, codec);
        expect(out.src.startsWith('data:image/png')).toBe(true);
        expect(codec.calls).toHaveLength(0);
    });

    it('scales a 1 MB PNG down so it fits, as WebP', async () => {
        const codec = fakeCodec(0.1);
        const file = new File([bytes(1024 * 1024, 'image/png')], 'photo.png', { type: 'image/png' });
        const out = await fitImage(file, MAX, codec);
        expect(out.src.startsWith('data:image/webp')).toBe(true);
        expect(out.alt).toBe('photo.png');
        expect(codec.calls[0].width).toBe(1600);
    });

    it('falls back to JPEG where the browser writes no WebP', async () => {
        const codec = fakeCodec(0.1, false);
        const file = new File([bytes(1024 * 1024, 'image/png')], 'photo.png', { type: 'image/png' });
        const out = await fitImage(file, MAX, codec);
        expect(out.src.startsWith('data:image/jpeg')).toBe(true);
    });

    it('refuses with image_too_large only when the smallest step does not fit', async () => {
        const codec = fakeCodec(10);
        const file = new File([bytes(1024 * 1024, 'image/jpeg')], 'huge.jpg', { type: 'image/jpeg' });
        await expect(fitImage(file, MAX, codec)).rejects.toThrow('image_too_large');
        expect(codec.calls.at(-1)?.width).toBe(640);
    });

    it('refuses a large picture the browser cannot decode as too large', async () => {
        const codec = { ...fakeCodec(0.1), decode: async () => { throw new Error('no decoder'); } };
        const file = new File([bytes(1024 * 1024, 'image/heic')], 'phone.heic', { type: 'image/heic' });
        await expect(fitImage(file, MAX, codec)).rejects.toThrow('image_too_large');
    });

    it('never redraws a large SVG', async () => {
        const codec = fakeCodec(0.1);
        const file = new File([bytes(1024 * 1024, 'image/svg+xml')], 'logo.svg', { type: 'image/svg+xml' });
        await expect(fitImage(file, MAX, codec)).rejects.toThrow('image_too_large');
        expect(codec.calls).toHaveLength(0);
    });
});
