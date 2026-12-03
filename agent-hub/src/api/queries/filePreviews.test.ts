import { describe, expect, it } from 'vitest';
import { nextPreviewWait } from './filePreviews';

/** While a preview is being made the panel asks again: half a second at first, growing, never more than three. */
describe('nextPreviewWait', () => {
    it('grows from half a second and is capped at three seconds, whatever the server suggests', () => {
        const waits = [1, 2, 3, 4, 5, 6, 10].map((n) => nextPreviewWait(n, 10_000));
        expect(waits).toEqual([500, 800, 1280, 2048, 3000, 3000, 3000]);
    });

    it('takes a shorter wait the server asks for', () => {
        expect(nextPreviewWait(6, 1500)).toBe(1500);
    });
});
