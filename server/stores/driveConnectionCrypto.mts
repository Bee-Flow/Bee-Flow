/**
 * The sealed fields of a connected drive folder (stores/driveConnections.mts): its label and, on Nextcloud, its path.
 * A folder name very often holds a client's name, so both follow the owner's encryption tier exactly the way a
 * document's body does: the Documents library's field envelopes (stores/lib/documentCrypto.js), with the resource
 * `drive_connection` and the row's id, so an envelope opens only as the field of the row it was written for.
 *
 *   - organisation without encryption: stored as written (like every other document field);
 *   - managed: sealed with the owner's escrowed key, readable without their session;
 *   - zero-knowledge: sealed with the owner's session key; without it the row reads as locked (label and path
 *     unavailable), never as an error and never as plaintext.
 *
 * What stays in clear: ids, provider, organisation, owner, kind, location id, access, timestamps and the opaque
 * provider ids (Nextcloud file id, OneDrive drive and item id).
 *
 * The one-row-per-folder rule needs to find a Nextcloud folder by its path without storing it: `lookupKey` is an
 * HMAC of the path under a per-owner key derived the same way (type `drive_connection_lookup`), never a plain hash.
 * Without encryption the path is stored as written, and so is the key (`p:` + path).
 */

import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const RESOURCE_TYPE = 'drive_connection';
export const LOOKUP_TYPE = 'drive_connection_lookup';
export const SEALED_FIELDS = Object.freeze(['label', 'target_path'] as const);

type CryptoContext = { scope: string; tier?: string; orgId?: string | null; userId?: string };
type Resource = { type: string; id: string; userId?: string; organizationId?: string | null };

/** The part of stores/lib/documentCrypto.js this file uses (a test hands in the real module with stubbed key sources). */
export interface ContentCrypto {
    writeContext(resource: Resource, forceShared?: boolean): Promise<CryptoContext | null>;
    keyFor(context: CryptoContext, type: string, id: string): Promise<Buffer>;
    seal(value: unknown, resource: Resource, field: string, opts?: { json?: boolean; context?: CryptoContext | null; key?: Buffer | null }): Promise<unknown>;
    open(value: unknown, type: string, id: string, field: string, json?: boolean): Promise<unknown>;
}

export function realContentCrypto(): ContentCrypto {
    return nodeRequire('./lib/documentCrypto.js') as ContentCrypto;
}

export interface Owner { id: string; userId: string; organizationId: string }

function resourceOf(owner: Owner): Resource {
    return { type: RESOURCE_TYPE, id: owner.id, userId: owner.userId, organizationId: owner.organizationId };
}

/** The values to store for a row's label and path (null path for OneDrive), sealed under one context and key. */
export async function sealFields(crypto: ContentCrypto, owner: Owner, plain: { label?: string; path?: string | null }): Promise<{ label?: string; path?: string | null }> {
    const resource = resourceOf(owner);
    const context = await crypto.writeContext(resource);
    const key = context ? await crypto.keyFor(context, RESOURCE_TYPE, owner.id) : null;
    const out: { label?: string; path?: string | null } = {};
    if (plain.label !== undefined) out.label = String(await crypto.seal(plain.label, resource, 'label', { context, key }));
    if (plain.path !== undefined) out.path = plain.path === null ? null : String(await crypto.seal(plain.path, resource, 'target_path', { context, key }));
    return out;
}

export const LOCKED: unique symbol = Symbol('locked');

/** A stored field opened for its row, LOCKED when the key is not available here (zero-knowledge without the session). */
export async function openField(crypto: ContentCrypto, rowId: string, field: string, value: unknown): Promise<string | null | typeof LOCKED> {
    if (value === null || value === undefined) return null;
    try {
        return String(await crypto.open(value, RESOURCE_TYPE, rowId, field));
    } catch (err) {
        if ((err as { status?: number }).status === 423) return LOCKED;
        throw err;
    }
}

/** The folder's identity for the one-row-per-folder rule (see the header). */
export async function lookupKey(crypto: ContentCrypto, owner: { userId: string; organizationId: string }, provider: string, target: { path?: string; driveId?: string; itemId?: string }): Promise<string> {
    if (provider !== 'nextcloud') return `o:${target.driveId}|${target.itemId}`;
    const path = String(target.path);
    const resource = { type: LOOKUP_TYPE, id: owner.userId, userId: owner.userId, organizationId: owner.organizationId };
    const context = await crypto.writeContext(resource);
    if (!context) return `p:${path}`;
    const key = await crypto.keyFor(context, LOOKUP_TYPE, owner.userId);
    return `h:${createHmac('sha256', key).update(`${provider}\u0000${path}`).digest('hex')}`;
}

/** Is a stored lookup key still the plaintext form (written before the organisation switched encryption on)? */
export function isPlainLookupKey(key: unknown): boolean {
    return typeof key === 'string' && key.startsWith('p:');
}
