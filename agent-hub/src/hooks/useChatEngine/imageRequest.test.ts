// The Image switch's mark for the message being sent (./imageRequest.ts).
import { describe, expect, it } from 'vitest';
import { markImageRequest, markResendImage, takeImageRequest } from './imageRequest';

describe('the image request mark', () => {
    it('is taken once by the request that follows it', () => {
        markImageRequest(1000);
        expect(takeImageRequest(1500)).toBe(true);
        expect(takeImageRequest(1600)).toBe(false);
    });

    it('is dropped when no request took it in time: a refused send never marks a later message', () => {
        markImageRequest(1000);
        expect(takeImageRequest(1000 + 6000)).toBe(false);
    });
});

describe('a regenerate or an edit', () => {
    it('asks for an image when the message did, or when the switch is on now', () => {
        markResendImage({ createImage: true }, undefined, 1000);
        expect(takeImageRequest(1010)).toBe(true);
        markResendImage({}, { createImage: true }, 1000);
        expect(takeImageRequest(1010)).toBe(true);
        markResendImage({}, { createImage: false }, 1000);
        expect(takeImageRequest(1010)).toBe(false);
    });
});
