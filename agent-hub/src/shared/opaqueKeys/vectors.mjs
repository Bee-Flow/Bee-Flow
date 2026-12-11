// @typecheck strict
/**
 * Recorded wraps with fixed randomness: the server, the browser and the phone each replay them
 * through their own copy of keys.mjs and must get the same bytes (checkVectors).
 */

import { PURPOSES, openDekForSession, recoveryWrapKey, sealDekForSession, toHex, unwrapDek, wrapDek, wrapKeyFromExport } from './keys.mjs';

/** A counter "random" source: deterministic bytes, so a wrap is reproducible. @param {number} seed */
export function countingRandom(seed) {
    let n = seed;
    return (/** @type {number} */ length) => {
        const out = new Uint8Array(length);
        for (let i = 0; i < length; i++) out[i] = (n++) & 0xff;
        return out;
    };
}

const bytes = (/** @type {number} */ start, /** @type {number} */ length) => countingRandom(start)(length);

// An export key and a session key as @serenity-kit/opaque writes them (base64url, 64 bytes).
export const VECTOR_INPUTS = Object.freeze({
    exportKey: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0-Pw',
    sessionKey: 'QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl9gYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1-fw',
    loginId: '6f1c0b52-0d7e-4a54-9a59-1f2f0c7e4b11',
});

/**
 * Every vector, computed now. The same function on every platform: a platform's test compares
 * the result with the frozen copy in vectors.json.
 */
export function computeVectors() {
    const dek = bytes(0xa0, 32);
    const recoveryKey = bytes(0x10, 32);
    const recoverySalt = bytes(0x50, 32);
    const passwordKey = wrapKeyFromExport(VECTOR_INPUTS.exportKey, PURPOSES.password);
    const pinKey = wrapKeyFromExport(VECTOR_INPUTS.exportKey, PURPOSES.pin);
    const recKey = recoveryWrapKey(recoveryKey, recoverySalt);
    return {
        dek: toHex(dek),
        passwordKey: toHex(passwordKey),
        pinKey: toHex(pinKey),
        recoveryKey: toHex(recKey),
        passwordWrap: wrapDek(dek, passwordKey, PURPOSES.password, countingRandom(1)),
        pinWrap: wrapDek(dek, pinKey, PURPOSES.pin, countingRandom(2)),
        recoveryWrap: wrapDek(dek, recKey, PURPOSES.recovery, countingRandom(3)),
        sessionWrap: sealDekForSession(dek, VECTOR_INPUTS.sessionKey, VECTOR_INPUTS.loginId, countingRandom(4)),
    };
}

/**
 * Compare the computed vectors with a frozen copy, and check each one opens again.
 * @param {ReturnType<typeof computeVectors>} frozen
 * @returns {string[]} what differs; empty when everything matches
 */
export function checkVectors(frozen) {
    const now = computeVectors();
    /** @type {string[]} */
    const problems = [];
    for (const key of /** @type {Array<keyof typeof now>} */ (Object.keys(now))) {
        if (JSON.stringify(now[key]) !== JSON.stringify(frozen[key])) problems.push(`${key} differs`);
    }
    const dek = toHex(bytes(0xa0, 32));
    const opened = [
        unwrapDek(frozen.passwordWrap, wrapKeyFromExport(VECTOR_INPUTS.exportKey, PURPOSES.password), PURPOSES.password),
        unwrapDek(frozen.pinWrap, wrapKeyFromExport(VECTOR_INPUTS.exportKey, PURPOSES.pin), PURPOSES.pin),
        unwrapDek(frozen.recoveryWrap, recoveryWrapKey(bytes(0x10, 32), bytes(0x50, 32)), PURPOSES.recovery),
        openDekForSession(frozen.sessionWrap, VECTOR_INPUTS.sessionKey, VECTOR_INPUTS.loginId),
    ];
    opened.forEach((got, i) => { if (!got || toHex(got) !== dek) problems.push(`vector ${i} does not open`); });
    return problems;
}
