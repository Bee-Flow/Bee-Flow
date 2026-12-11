// Whether a sealed call seals. In the app it always does.
//
// The unit tests of a screen run on a mocked transport and pin the JSON that screen sends, so
// their setup (src/test/setup.ts) turns sealing off: a sealed call then goes out the way a server
// without the seal gets it. The seal on the typed requests has its own test (api/pqSeal.test.ts),
// and the server's journeys run every sealed route through the real exchange.
//
// No imports, on purpose: the test setup loads this file before a test swaps the transport.

let sealing = true;

export const sealingOn = (): boolean => sealing;

/** Test seam (src/test/setup.ts, api/pqSeal.test.ts). Nothing in the app calls this. */
export function __setSealingForTests(on: boolean): void {
    sealing = on;
}
