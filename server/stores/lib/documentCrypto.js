// @typecheck
'use strict';

const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { buildEnvelope, openEnvelope, isEnvelope } = require('./fieldEnvelope');
const { HttpError } = require('../../shared/httpErrors');

const sessions = new AsyncLocalStorage();
function withDocumentEncryptionSession(/** @type {import('express').Request} */ req, _res, next) { sessions.run(req, next); }

const keySources = {
    policy: async (orgId) => {
        if (!orgId) return { enabled: false, tier: 'none' };
        const db = require('../../db');
        const schema = await db.getOne("SELECT to_regclass('public.organizations') AS present");
        if (!schema?.present) return { enabled: false, tier: 'none' };
        const row = await db.getOne('SELECT to_jsonb(o) AS policy FROM organizations o WHERE id = $1', [orgId]);
        return require('../encryptionPolicy').policyFromRow(row?.policy);
    },
    userKey: (userId, orgId) => require('../../auth/orgEscrow').getOrCreateUserDek(userId, orgId),
    orgKey: (orgId) => require('../../auth/transcriptEscrow').getTranscriptDek(orgId),
    // A project's stored key ring (security/scopeKeyRing.mts): a member through their grant, background work through escrow.
    projectKey: (projectId) => require('../../auth/projectEscrow').projectKeyRing(projectId),
};

function metadata(resource) {
    return { type: resource.type, id: resource.id, userId: resource.userId, orgId: resource.organizationId || null,
        shared: ['organisation', 'project'].includes(resource.cryptoContext?.scope) || !!resource.projectId || resource.visibility === 'team' || ['organisation', 'restricted'].includes(resource.sharingAudience) };
}

/**
 * Whose key seals a resource: its owner's ('user'), its project's ('project', the project's stored key, so every
 * member opens it through their own grant) or its organisation's ('organisation'). A value names the scope it was
 * sealed under (`documentContext`), so content sealed under the organisation's key before projects had their own stays
 * readable, and is sealed under the project's key at its next write.
 */
function scopeOf(resource, shared) {
    if (!shared) return 'user';
    // Shared with the organisation or with chosen people reaches past the project's members: the organisation's key.
    const beyondProject = resource.visibility === 'team' || ['organisation', 'restricted'].includes(resource.sharingAudience);
    return resource.projectId && !beyondProject ? 'project' : 'organisation';
}

async function writeContext(resource, forceShared) {
    const meta = metadata(resource);
    const scope = scopeOf(resource, forceShared ?? meta.shared);
    const policy = await keySources.policy(meta.orgId);
    const project = scope === 'project' ? { projectId: resource.projectId } : {};
    if (!policy.enabled) return resource.cryptoContext ? { ...resource.cryptoContext, scope, ...project } : null;
    return { scope, tier: policy.tier, orgId: meta.orgId, userId: meta.userId, ...project };
}

/** The root key of a user or organisation context: the organisation's, the user's escrowed one, or the session's. */
async function rootKeyFor(context) {
    if (context.scope === 'organisation') return keySources.orgKey(context.orgId);
    if (context.tier === 'managed') return keySources.userKey(context.userId, context.orgId);
    const session = sessions.getStore()?.session;
    return session?.user?.id === context.userId && session.encryptionKey ? Buffer.from(session.encryptionKey, 'base64') : null;
}

async function keyFor(context, type, id) {
    try {
        if (context.scope === 'project') return projectDocumentKey(await keySources.projectKey(context.projectId), context, type, id);
        const root = await rootKeyFor(context);
        if (!Buffer.isBuffer(root) || root.length !== 32) throw new Error('Missing key');
        return Buffer.from(crypto.hkdfSync('sha256', root, Buffer.from('beeflow:document:v1'),
            JSON.stringify([context.scope, context.orgId || '', context.userId || '', type, id]), 32));
    } catch (e) {
        // No grant for this project, or automations off for it: the refusal says so itself.
        if (require('../../security/scopeKeyRing.mts').isScopeKeyRefusal(e)) throw e;
        // The user sees "not unlocked"; the log says why (a broken org escrow key looks the same to them).
        require('../../telemetry/log').warn(`[DocumentCrypto] no ${context.scope}/${context.tier} key for org ${context.orgId || '-'}: ${e.message}`);
        throw new HttpError(423, 'document_encryption_key_unavailable', 'Your encryption key is not loaded in this session. Sign in again (or enter your encryption PIN) to unlock it, then try again.');
    }
}

/**
 * The key of one document under its project's key ring: every version derived the same way (security/keyRing.mts
 * mapRing), so a value names the version it was sealed under and stays readable after the key rotates.
 */
function projectDocumentKey(ring, context, type, id) {
    if (!Buffer.isBuffer(ring) || ring.length !== 32) throw new Error('Missing key');
    const info = JSON.stringify([context.scope, context.projectId || '', type, id]);
    return require('../../security/keyRing.mts').mapRing(ring, (key) => Buffer.from(crypto.hkdfSync('sha256', key, Buffer.from('beeflow:document:v1'), info, 32)));
}

function aad(type, id, field, context) {
    const base = ['bfdoc:v1', type, id, field, context.scope, context.tier, context.orgId, context.userId];
    return JSON.stringify(context.scope === 'project' ? [...base, context.projectId || ''] : base);
}

function envelopeOf(value) {
    if (!isEnvelope(value)) return null;
    return typeof value === 'string' ? JSON.parse(value) : value;
}

async function open(value, type, id, field, json = false, resolvedKey = null) {
    const envelope = envelopeOf(value);
    if (!envelope) return value;
    if (!envelope.documentContext) throw new HttpError(423, 'document_encryption_invalid', 'This document has an unsupported encryption envelope.');
    const context = envelope.documentContext;
    try {
        const key = resolvedKey || await keyFor(context, type, id);
        const plain = openEnvelope(envelope, key, aad(type, id, field, context));
        return json ? JSON.parse(plain) : plain;
    } catch (e) {
        if (e.status) throw e;
        throw new HttpError(423, 'document_decryption_failed', 'The encrypted document could not be opened.');
    }
}

/**
 * @param {any} value
 * @param {DocumentResource} resource
 * @param {string} field
 * @param {{ json?: boolean, context?: any, key?: any }} [opts]
 */
async function seal(value, resource, field, { json = false, context, key: resolvedKey = null } = {}) {
    if (value === undefined || value === null) return value;
    const ctx = context === undefined ? await writeContext(resource) : context;
    // Existing encrypted data never becomes plaintext just because the policy was disabled.
    if (!ctx) return value;
    const plain = await open(value, resource.type, resource.id, field, json);
    const key = resolvedKey || await keyFor(ctx, resource.type, resource.id);
    const envelope = { ...buildEnvelope(json ? JSON.stringify(plain) : String(plain), key,
        aad(resource.type, resource.id, field, ctx)), documentContext: ctx,
        documentResource: { type: resource.type, id: resource.id, field, json } };
    return json ? envelope : JSON.stringify(envelope);
}

function resourceOf(row, type = 'document') {
    return { type, id: row.id, userId: row.user_id, organizationId: row.organization_id,
        projectId: row.project_id, visibility: row.visibility, sharingAudience: row.sharing_audience,
        cryptoContext: row._contentCryptoContext || Object.values(row).map(envelopeOf).find((value) => value?.documentContext)?.documentContext };
}

function resourceOfDocument(doc) {
    return { ...doc, type: 'document', sharingAudience: doc.sharing?.audience };
}

// Read only field envelopes; SQL filtering, counts and permission metadata stay in SQL.
async function openRow(row) {
    if (!row) return row;
    const out = { ...row };
    for (const [field, value] of Object.entries(row)) {
        const envelope = envelopeOf(value);
        if (!envelope?.documentResource) continue;
        const resource = envelope.documentResource;
        if (resource.field !== field || (row.id && row.id !== resource.id)) {
            throw new HttpError(423, 'document_encryption_invalid', 'The encrypted content does not belong to this document.');
        }
        out[field] = await open(value, resource.type, resource.id, field, resource.json);
        out._contentCryptoContext = envelope.documentContext;
    }
    return out;
}

function readingClient(client) {
    return { ...client, query: async (...args) => {
        const result = await client.query(...args);
        return { ...result, rows: await Promise.all((result.rows || []).map(openRow)) };
    } };
}

function readingDb(db) {
    return { ...db,
        getOne: async (...args) => openRow(await db.getOne(...args)),
        getAll: async (...args) => Promise.all((await db.getAll(...args)).map(openRow)),
        withTransaction: (fn) => db.withTransaction((client) => fn(readingClient(client))),
    };
}

const DOCUMENT_FIELDS = { body_html: false, css: false, settings: true };
const NOTEBOOK_FIELDS = { document_content: false, document_md: false, instructions: false, settings: true, preview: false };
async function openFields(row, type, fields) {
    if (!row) return row;
    const out = { ...row };
    for (const [field, json] of Object.entries(fields)) if (out[field] !== undefined) out[field] = await open(out[field], type, row.id, field, json);
    return out;
}
async function sealFields(row, resource, fields, context) {
    const out = { ...row };
    const ctx = context === undefined ? await writeContext(resource) : context;
    const key = ctx ? await keyFor(ctx, resource.type, resource.id) : null;
    for (const [field, json] of Object.entries(fields)) if (out[field] !== undefined) out[field] = await seal(out[field], resource, field, { json, context: ctx, key });
    return out;
}

module.exports = { keySources, sessions, withDocumentEncryptionSession, writeContext, scopeOf, resourceOf,
    resourceOfDocument, readingDb, readingClient, keyFor, openRow, open, seal, openFields, sealFields, DOCUMENT_FIELDS, NOTEBOOK_FIELDS, envelopeOf };

/**
 * @typedef {{ scope: string, tier?: string, orgId?: string | null, userId?: string, projectId?: string | null }} CryptoContext
 * @typedef {{ type: string, id: string, userId?: string, organizationId?: string | null, projectId?: string | null,
 *   visibility?: string, sharingAudience?: string, cryptoContext?: CryptoContext | null }} DocumentResource
 * @typedef {{ documentContext?: CryptoContext, documentResource?: { type: string, id: string, field: string, json?: boolean },
 *   [key: string]: unknown }} DocumentEnvelope
 * @typedef {{ id: string, _contentCryptoContext?: CryptoContext, [key: string]: unknown }} StoredRow
 * @typedef {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: StoredRow[] }> }} QueryClient
 */

/**
 * @typedef {{ getOne: (sql: string, params?: unknown[]) => Promise<StoredRow>, getAll: (sql: string, params?: unknown[]) => Promise<StoredRow[]>,
 *   withTransaction: <T>(fn: (client: QueryClient) => Promise<T>) => Promise<T> }} ReadingDbCore
 */
