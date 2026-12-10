import { describe, expect, it } from 'vitest';
import frozen from '@shared/opaqueKeys/vectors.json';
import { checkVectors } from '@shared/opaqueKeys/vectors.mjs';

// The browser replays the OPAQUE v2 key vectors the server recorded (server/shared/opaqueKeys).
describe('OPAQUE v2 key vectors', () => {
    it('replay byte for byte', () => {
        expect(checkVectors(frozen)).toEqual([]);
    });
});
