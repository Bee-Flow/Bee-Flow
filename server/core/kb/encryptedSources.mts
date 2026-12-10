/**
 * encryptedSources.mts: whether a knowledge base takes in sources from encrypted surfaces (meetings, notebooks).
 *
 * A knowledge base has to stay searchable, so its chunks, full-text index and embeddings are plaintext to the server.
 * A meeting transcript is encrypted where it lives; ingested into a base it is not. The organisation setting
 * "do not index encrypted sources" keeps that from happening by accident: with it on, a source of the kinds below adds
 * nothing NEW to a base (documents already in a base stay, and are updated as before: the setting applies to new
 * ingests only, so nothing disappears).
 *
 * Default: off on Managed (the server holds the keys anyway), on on zero-knowledge. A stored choice wins.
 * Storage: the config row `org_kb_skip_encrypted_<orgId>` = `{ enabled, updatedAt, updatedBy }`.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** The kinds of knowledge source whose items come from an encrypted surface. */
export const ENCRYPTED_SOURCE_KINDS: readonly string[] = Object.freeze(['meeting_tag']);
/** The `source_type` of documents that came from an encrypted surface, for the warning in the knowledge base UI. */
export const ENCRYPTED_SOURCE_TYPES: readonly string[] = Object.freeze(['meeting', 'notebook_source']);

export const CONFIG_KEY_PREFIX = 'org_kb_skip_encrypted_';

export interface EncryptedSourcesDeps {
    getConfig: (key: string) => Promise<{ enabled?: unknown } | null | undefined>;
    setConfig: (key: string, value: unknown) => Promise<unknown>;
    tierOf: (orgId: string) => Promise<string>;
}

function realDeps(): EncryptedSourcesDeps {
    const store = nodeRequire('../../stores/configStore.js') as Pick<EncryptedSourcesDeps, 'getConfig' | 'setConfig'>;
    return {
        getConfig: (key) => store.getConfig(key),
        setConfig: (key, value) => store.setConfig(key, value),
        tierOf: async (orgId) => (await (nodeRequire('../../stores/encryptionPolicy.js') as { resolvePolicy: (id: string) => Promise<{ tier: string }> }).resolvePolicy(orgId)).tier,
    };
}

/** The setting as an admin sees it: the effective value, and whether it is the default or a stored choice. */
export async function encryptedSourcesSetting(orgId: string, deps: EncryptedSourcesDeps = realDeps()): Promise<{ skip: boolean; isDefault: boolean }> {
    const stored = await deps.getConfig(`${CONFIG_KEY_PREFIX}${orgId}`);
    if (stored && typeof stored.enabled === 'boolean') return { skip: stored.enabled, isDefault: false };
    return { skip: (await deps.tierOf(orgId)) === 'zk', isDefault: true };
}

/** True when a new item of this source kind must not be indexed for this organisation. */
export async function skipsEncryptedSource(orgId: string | null | undefined, kind: string, deps?: EncryptedSourcesDeps): Promise<boolean> {
    if (!orgId || !ENCRYPTED_SOURCE_KINDS.includes(kind)) return false;
    return (await encryptedSourcesSetting(orgId, deps)).skip;
}

export async function saveEncryptedSourcesSetting(orgId: string, enabled: boolean, actorId: string | null, deps: EncryptedSourcesDeps = realDeps()): Promise<void> {
    await deps.setConfig(`${CONFIG_KEY_PREFIX}${orgId}`, { enabled, updatedAt: new Date().toISOString(), updatedBy: actorId });
}
