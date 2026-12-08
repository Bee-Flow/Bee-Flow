import { describe, expect, it } from 'vitest';

import { checkVectors } from '@shared/pqSeal/vectorCheck.mjs';
import recorded from '@shared/pqSeal/vectors.json';

// JSON widens `pq: 'v1'` to a string; the check reads every field itself.
const vectors = recorded as unknown as Parameters<typeof checkVectors>[0];

// The recorded exchanges of the transport seal (server/shared/pqSeal/vectors.json, written by
// the server's generator). The browser's copy of the seal must write the same bytes and open
// them: that is what makes a request sealed here readable by the server.
describe('the transport seal vectors', () => {
    it('the browser reproduces and opens every recorded exchange', () => {
        expect(vectors.cases.length).toBeGreaterThanOrEqual(4);
        expect(checkVectors(vectors)).toEqual([]);
    });

    it('notices a changed byte in a recorded exchange', () => {
        const changed = structuredClone(vectors);
        const ct = changed.cases[0].request.ct;
        changed.cases[0].request.ct = (ct.startsWith('A') ? 'B' : 'A') + ct.slice(1);
        expect(checkVectors(changed).length).toBeGreaterThan(0);
    });
});
