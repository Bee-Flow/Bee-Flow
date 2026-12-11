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
 * The derived key of a member a connector session was ever made for (linked to a Nextcloud account, MASTER_ENCRYPTION_KEY
 * set), or null. For the conversion that moves their rows to their own key (stores/privateContentConversion.mts), which
 * also runs after the transition window closed. The caller zeroes it.
 */
export async function connectorDerivedKeyFor(userId: string | null | undefined): Promise<Buffer | null> {
    if (!userId || !process.env.MASTER_ENCRYPTION_KEY) return null;
    const user = await (nodeRequire('../stores/userStore.js') as { getUser: (id: string) => Promise<{ nc_uid?: string | null } | null> }).getUser(userId);
    return user?.nc_uid ? derivedKey(userId) : null;
}

/** The key id the member's key of the tier before a switch goes by inside a ring; it is never written. */
export const TIER_LEGACY_KID = 'legacy:previous-tier';

/**
 * `key` (the member's own content key) as a ring that also opens their embed-written rows and, given `previousTierKey`,
 * the rows sealed under the key of their tier before a switch (managed: the session key; zero-knowledge: the escrowed
 * one), or `key` itself when there is nothing to add. Values are still written under `key` alone, without a key id.
 * The conversion (stores/privateContentConversion.mts) moves those rows to `key`; until then every read through an
 * older key is counted as `fallback_key_read`.
 */
export async function withConnectorLegacyKey(key: Buffer, userId: string | null | undefined, previousTierKey: Buffer | null = null): Promise<Buffer> {
    const keys = new Map<string, Buffer>([['', key]]);
    if (previousTierKey && previousTierKey.length === 32 && !previousTierKey.equals(key)) keys.set(TIER_LEGACY_KID, previousTierKey);
    let legacy: Buffer | null = null;
    if (userId && process.env.MASTER_ENCRYPTION_KEY && isFallbackOpen()) {
        const user = await (nodeRequire('../stores/userStore.js') as { getUser: (id: string) => Promise<{ nc_uid?: string | null } | null> }).getUser(userId);
        legacy = user?.nc_uid ? derivedKey(userId) : null;
        if (legacy && !legacy.equals(key)) keys.set(CONNECTOR_LEGACY_KID, legacy);
    }
    if (keys.size === 1) return key;
    try {
        return makeKeyRing({
            kid: '',
            keys,
            onLegacy: (kid) => noteLegacyUse('fallback_key_read', kid === TIER_LEGACY_KID ? 'tier_switch' : 'connector_session'),
        });
    } finally {
        legacy?.fill(0);
    }
}
