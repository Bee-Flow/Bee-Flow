/**
 * Content a zero-knowledge member wrote inside the Nextcloud embed before connector sessions stopped carrying a key
 * the server derives from its own master key (auth/connectorJwtPhases.js `connectorSessionKey`). Those rows are sealed
 * under that derived key, not under the member's own. While the transition window is open (security/cryptoTransition
 * .mts) a reader with the member's key also tries the derived one for a value that names no key id, and every such
 * read is counted as `fallback_key_read`, so an operator sees when nothing is left on it.
 *
 * Only for members linked to a Nextcloud account (the only ones a connector session was ever made for), and only
 * with MASTER_ENCRYPTION_KEY set. Deriving the key costs a PBKDF2 run, so it is cached briefly
 * (auth/connectorKeyCache.js).
 */

import { createRequire } from 'node:module';
import { makeKeyRing } from '../security/keyRing.mts';
import { isFallbackOpen, noteLegacyUse } from '../security/cryptoTransition.mts';

const nodeRequire = createRequire(import.meta.url);
const cache = (nodeRequire('./connectorKeyCache.js') as { createKeyCache: () => { get: (u: string) => string | null; set: (u: string, v: string) => void } }).createKeyCache();

/** The key id the derived key goes by inside a ring; it is never written. */
export const CONNECTOR_LEGACY_KID = 'legacy:connector-derived';

function derivedKey(userId: string): Buffer | null {
    const hit = cache.get(userId);
    if (hit) return Buffer.from(hit, 'base64');
    const { getFallbackEncryptionKey } = nodeRequire('./encryptionCompat.js') as { getFallbackEncryptionKey: (u: string) => string };
    const b64 = getFallbackEncryptionKey(userId);
    cache.set(userId, b64);
    return Buffer.from(b64, 'base64');
}

/**
 * `key` (the member's own content key) as a ring that also opens their embed-written rows, or `key` itself when there
 * is nothing to add. Values are still written under `key` alone, without a key id.
 */
export async function withConnectorLegacyKey(key: Buffer, userId: string | null | undefined): Promise<Buffer> {
    if (!userId || !process.env.MASTER_ENCRYPTION_KEY || !isFallbackOpen()) return key;
    const user = await (nodeRequire('../stores/userStore.js') as { getUser: (id: string) => Promise<{ nc_uid?: string | null } | null> }).getUser(userId);
    if (!user?.nc_uid) return key;
    const legacy = derivedKey(userId);
    if (!legacy || legacy.equals(key)) return key;
    try {
        return makeKeyRing({
            kid: '',
            keys: new Map([['', key], [CONNECTOR_LEGACY_KID, legacy]]),
            onLegacy: () => noteLegacyUse('fallback_key_read', 'connector_session'),
        });
    } finally {
        legacy.fill(0);
    }
}
