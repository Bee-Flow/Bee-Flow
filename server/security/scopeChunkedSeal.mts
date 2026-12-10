/**
 * Large files sealed under a scope key, as a stream (./chunkedSeal.mts): the scope finds the key, the format does the
 * chunks. Same rules as ./scopeSeal.mts: a member opens through their grant, background work through the scope's
 * escrow, and without either the seal or the open is refused (`scope_automations_off`), never written in clear.
 *
 *   const sealer = await sealStreamForScope({ type: 'o', id: orgId }, { purpose: 'meeting.audio', bindings: [name] });
 *   await pipeline(fs.createReadStream(src), sealer, fs.createWriteStream(dest));
 *   await pipeline(fs.createReadStream(dest), openStreamForScope({ purpose: 'meeting.audio', bindings: [name] }), out);
 */

import type { Transform } from 'node:stream';
import { ChunkedSealError, openRangeStream, openStream, sealStream, type ChunkedHeader, type ChunkedPlace, type RangePlan } from './chunkedSeal.mts';
import { ringKid } from './keyRing.mts';
import { keyForKid, ringForScope, type ScopeTarget } from './scopeSeal.mts';

/** A stream that seals under the active key of `scope`. Resolving the key happens now, before any byte flows. */
export async function sealStreamForScope(scope: ScopeTarget, place: ChunkedPlace & { chunkSize?: number }): Promise<Transform> {
    const ring = await ringForScope(scope);
    try {
        return sealStream({ ...place, key: ring, kid: ringKid(ring) as string });
    } finally {
        ring.fill(0);
    }
}

/** A stream that opens a chunked sealed file (and passes a file in clear through), for the current asker. */
export function openStreamForScope(place: ChunkedPlace): Transform {
    return openStream({ ...place, keyFor: keyForKid });
}

/** A stream that opens the stored bytes of one range plan. */
export async function openRangeForScope(header: ChunkedHeader, plan: RangePlan, place: ChunkedPlace): Promise<Transform> {
    const key = await keyForKid(header.kid);
    if (!key) throw new ChunkedSealError('bad_format', `no key for ${header.kid}`);
    try {
        return openRangeStream({ ...place, key, header, plan });
    } finally {
        key.fill(0);
    }
}
