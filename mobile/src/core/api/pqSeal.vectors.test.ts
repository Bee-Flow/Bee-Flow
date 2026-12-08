/**
 * The recorded exchanges of the transport seal (server/shared/pqSeal/vectors.json,
 * written by the server's generator and copied into vendor/ with the code).
 *
 * The phone's copy of the seal must write the same bytes and open them: that
 * is what makes a request sealed here readable by the server. The server and
 * the browser run the same check on their own copies.
 */

import { checkVectors } from '../crypto/pqSeal/vendor/vectorCheck.mjs';
import recorded from '../crypto/pqSeal/vendor/vectors.json';

type Recorded = { cases: { request: { ct: string } }[] };
const vectors = recorded as unknown as Recorded;

describe('the transport seal vectors', () => {
    it('the phone reproduces and opens every recorded exchange', () => {
        expect(vectors.cases.length).toBeGreaterThanOrEqual(4);
        expect(checkVectors(vectors)).toEqual([]);
    });

    it('notices a changed byte in a recorded exchange', () => {
        const changed = JSON.parse(JSON.stringify(vectors)) as Recorded;
        const first = changed.cases[0]!;
        first.request.ct = (first.request.ct.startsWith('A') ? 'B' : 'A') + first.request.ct.slice(1);
        expect(checkVectors(changed).length).toBeGreaterThan(0);
    });
});
