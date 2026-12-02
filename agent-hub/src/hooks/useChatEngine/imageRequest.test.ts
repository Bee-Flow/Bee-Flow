// The Image switch's mark for the one message being sent (./imageRequest.ts).
import { describe, expect, it } from 'vitest';
import { markImageRequest, takeImageRequest } from './imageRequest';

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
