/**
 * Objects in storage that are sealed with a scope key (security/scopeSeal.mts): the bytes in the bucket are an
 * envelope v2 (`BFE2|…`), bound to the object key, and the object's metadata says so. Readers do not change:
 * storageStore.streamFile opens a sealed object before it hands out the stream, and headFile reports the length
 * of the plaintext, so the storage proxy, downloads and range requests see the file as it was uploaded.
 *
 *   metadata  bf-sealed = 'e2', bf-plain-length = <bytes of the plaintext>
 *   bound to  [objectKey]  (a sealed object copied to another key does not open there)
 *
 * A sealed object is held in memory to open it (it is one envelope, not a stream of chunks), so only callers that
 * already upload a Buffer use it. Objects without the marker are returned untouched.
 */

import { Readable } from 'node:stream';
import { openBytesForScope, sealBytesForScope, type ScopeTarget } from '../../security/scopeSeal.mts';

export const PURPOSE = 'storage.object';
export const SEALED_META = 'bf-sealed';
export const PLAIN_LENGTH_META = 'bf-plain-length';

type Metadata = Record<string, string>;
type Range = { start: number; end: number } | null;

export interface StreamResult {
    stream: Readable;
    contentType: string;
    contentLength: number;
    totalLength: number;
    contentRange: string | null;
    metadata: Metadata;
}

type StreamStored = (key: string, opts?: { range?: Range; signal?: AbortSignal }) => Promise<StreamResult>;
type UploadFile = (key: string, buffer: Buffer, contentType: string, metadata?: Metadata | null) => Promise<{ key: string }>;

export function isSealedObject(metadata: Metadata | null | undefined): boolean {
    return !!metadata && metadata[SEALED_META] === 'e2';
}

/** The length a reader sees: the plaintext's for a sealed object, the stored one otherwise. */
export function plainLength(metadata: Metadata | null | undefined, storedLength: number): number {
    if (!isSealedObject(metadata)) return storedLength;
    const n = Number(metadata?.[PLAIN_LENGTH_META]);
    return Number.isFinite(n) && n >= 0 ? n : storedLength;
}

/** Seal `buffer` under `scope` and upload it. Refuses (ScopeAutomationsOff) rather than store it in clear. */
export async function uploadSealed(
    uploadFile: UploadFile, key: string, buffer: Buffer, contentType: string, scope: ScopeTarget, metadata: Metadata | null = null,
): Promise<{ key: string }> {
    const sealed = await sealBytesForScope(scope, { purpose: PURPOSE, bindings: [key], plaintext: buffer });
    return uploadFile(key, sealed, contentType, {
        ...(metadata ?? {}),
        [SEALED_META]: 'e2',
        [PLAIN_LENGTH_META]: String(buffer.length),
    });
}

async function readAll(stream: Readable): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const chunk of stream) parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    return Buffer.concat(parts);
}

/** Turn the stored result of a sealed object into the result for its plaintext, range included. */
export async function openStreamResult(
    key: string, stored: StreamResult, { range = null, signal }: { range?: Range; signal?: AbortSignal }, streamStored: StreamStored,
): Promise<StreamResult> {
    let whole = stored;
    if (range) {
        // The stored bytes of a range are not a range of the plaintext: fetch the whole object.
        stored.stream.destroy();
        whole = await streamStored(key, { signal });
    }
    const plain = await openBytesForScope(await readAll(whole.stream), { purpose: PURPOSE, bindings: [key] });
    const total = plain.length;
    const body = range ? plain.subarray(range.start, Math.min(range.end, total - 1) + 1) : plain;
    return {
        stream: Readable.from([body]),
        contentType: whole.contentType,
        contentLength: body.length,
        totalLength: total,
        contentRange: range ? `bytes ${range.start}-${range.start + body.length - 1}/${total}` : null,
        metadata: whole.metadata,
    };
}
