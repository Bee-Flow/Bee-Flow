import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { MAX_IMAGES_PER_TURN, MAX_IMAGE_BYTES, MAX_IMAGE_BYTES_PER_TURN } from './composerImages';

// A file of its own: the server module needs server/node_modules, so this runs in the
// "Frontend tests (server deps)" job (agent-hub/.server-deps-tests.json), not in a shard.
describe('limits agree with the server', () => {
    // The composer's limits are a courtesy mirror of inboundImages.js; this is
    // what stops them drifting apart unnoticed.
    const server = createRequire(import.meta.url)('../../../../../../../server/usecases/ai/appStudioBuilder/inboundImages.js');

    it('the per-turn image count and the total size are the server\'s', () => {
        expect(MAX_IMAGES_PER_TURN).toBe(server.MAX_IMAGES_PER_TURN);
        expect(MAX_IMAGE_BYTES).toBe(server.MAX_IMAGE_BYTES);
        expect(MAX_IMAGE_BYTES_PER_TURN).toBe(server.MAX_IMAGE_BYTES_PER_TURN);
    });
});
