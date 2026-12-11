/** Types for vectors.mjs beside this file (a generated copy of server/shared/opaqueKeys/vectors.mjs). */

import type { KeyEnvelope, RandomBytes } from './index.mjs';

export interface OpaqueKeyVectors {
    dek: string;
    passwordKey: string;
    pinKey: string;
    recoveryKey: string;
    passwordWrap: KeyEnvelope;
    pinWrap: KeyEnvelope;
    recoveryWrap: KeyEnvelope;
    sessionWrap: KeyEnvelope;
}

export function countingRandom(seed: number): RandomBytes;
export const VECTOR_INPUTS: Readonly<{ exportKey: string; sessionKey: string; loginId: string }>;
export function computeVectors(): OpaqueKeyVectors;
export function checkVectors(frozen: OpaqueKeyVectors): string[];
