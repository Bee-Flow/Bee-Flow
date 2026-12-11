import { describe, expect, it } from 'vitest';
import frozen from '@shared/opaqueKeys/vectors.json';
import { checkVectors } from '@shared/opaqueKeys/vectors.mjs';

// The browser replays the OPAQUE v2 key vectors the server recorded (server/shared/opaqueKeys).
describe('OPAQUE v2 key vectors', () => {
    it('replay byte for byte', () => {
        // JSON widens `v: 2` to a number; the replay checks the version itself.
        expect(checkVectors(frozen as Parameters<typeof checkVectors>[0])).toEqual([]);
    });
});
