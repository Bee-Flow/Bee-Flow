/** Differential: the wait before asking for a rendition again, against the web's own function. */

import { loadWebFunctions } from '@/shared/testing/webModule';

import { nextPreviewWait } from './previewWait';

const web = loadWebFunctions<{ nextPreviewWait: (tries: number, hint: number) => number }>('api/queries/filePreviews.ts', ['nextPreviewWait'], {
    FIRST_WAIT_MS: 500, MAX_WAIT_MS: 3000, WAIT_GROWTH: 1.6,
});

it('waits as the web does', () => {
    for (const tries of [0, 1, 2, 3, 5, 9]) {
        for (const hint of [100, 700, 3000, 60_000]) expect(nextPreviewWait(tries, hint)).toBe(web.nextPreviewWait(tries, hint));
    }
});
