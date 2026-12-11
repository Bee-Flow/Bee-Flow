// @typecheck strict
/**
 * OPAQUE v2 key wrapping, the one format of the server, the browser and the phone (keys.mjs).
 * The browser and the phone run generated copies of this folder (scripts/shared-mirror.manifest.json).
 */

export {
    DEK_BYTES,
    ENVELOPE_VERSION,
    OPAQUE_SUITE,
    PURPOSES,
    RECOVERY_KEY_BYTES,
    RECOVERY_SALT_BYTES,
    formatRecoveryKey,
    fromHex,
    generateRecoveryKey,
    isV2Envelope,
    keyBytes,
    openDekForSession,
    parseRecoveryKey,
    recoveryWrapKey,
    sealDekForSession,
    toHex,
    unwrapDek,
    wipe,
    wrapDek,
    wrapKeyFromExport,
} from './keys.mjs';
