/**
 * Types for vectorCheck.mjs beside this file (a byte-for-byte copy of
 * server/shared/pqSeal/vectorCheck.mjs; see index.d.mts).
 */

/** Replays the recorded exchanges of vectors.json; the list of problems is empty when the code and the file agree. */
export function checkVectors(vectors: unknown): string[];
