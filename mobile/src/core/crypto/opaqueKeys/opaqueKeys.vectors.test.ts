/**
 * The phone replays the OPAQUE v2 key vectors the server recorded (server/shared/opaqueKeys):
 * the same wraps, byte for byte, through the vendored copy.
 */

import frozen from './vendor/vectors.json';
import { checkVectors, type OpaqueKeyVectors } from './vendor/vectors.mjs';
import { PURPOSES, sealDekForSession, unwrapDek, wrapDek, wrapKeyFromExport, openDekForSession } from './index';

describe('OPAQUE v2 key vectors', () => {
    it('replay byte for byte', () => {
        expect(checkVectors(frozen as OpaqueKeyVectors)).toEqual([]);
    });

    it('wrap with the phone randomness and open again', () => {
        const dek = new Uint8Array(32).fill(7);
        const key = wrapKeyFromExport('AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0-Pw', PURPOSES.pin);
        expect(unwrapDek(wrapDek(dek, key, PURPOSES.pin), key, PURPOSES.pin)).toEqual(dek);
        const session = 'QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl9gYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1-fw';
        expect(openDekForSession(sealDekForSession(dek, session, 'l-1'), session, 'l-1')).toEqual(dek);
    });
});
