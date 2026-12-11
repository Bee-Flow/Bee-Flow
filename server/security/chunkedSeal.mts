/**
 * A sealed format for files too large to hold in memory (a meeting recording can be 500 MB): the plaintext is cut
 * into chunks of a fixed size, and each chunk is its own AES-256-GCM seal. Writing and reading are streams, and a
 * byte range of the plaintext opens only the chunks it covers.
 *
 *   header   'BFC1' | kidLen (1) | kid | salt (16) | chunkSize (uint32 BE)
 *   chunk i  ciphertext (chunkSize bytes, the last one shorter, possibly empty) | tag (16)
 *
 *   file key = HKDF-SHA256(scope key, salt, 'bf-chunked-v1|<purpose>|<kid>')   one key per file
 *   IV i     = 0x00000000 | uint64 BE i                                           unique per file key
 *   AAD i    = 'bf-chunked-v1|<purpose>|<kid>|<chunkSize>|<bindings…>|<i>|<final 0/1>'
 *
 * The chunk index and the final flag are in the AAD, so chunks cannot be reordered, dropped, or cut off at a chunk
 * boundary without the open failing: the reader opens the last chunk it sees as final and every other one as not. A
 * file always has a final chunk, the empty file included. The bindings pin the file to its place (an object key), as
 * in the envelope format (./envelope.mts), and the kid names the version of the scope key that sealed it.
 *
 * Reading is format-driven: `openStream` passes bytes that do not start with the magic through unchanged, so a file
 * written before it was sealed stays readable until the conversion reaches it.
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { Transform, type TransformCallback } from 'node:stream';
import { aadOf, isKid, KEY_LENGTH, TAG_LENGTH, type Binding } from './envelope.mts';

export const CHUNKED_MAGIC: Buffer = Buffer.from('BFC1', 'ascii');
export const DEFAULT_CHUNK_SIZE = 1024 * 1024;
const SALT_LENGTH = 16;
const MAX_KID = 80;
/** Bytes a header can take at most: enough to read before parsing one. */
export const MAX_HEADER_LENGTH = CHUNKED_MAGIC.length + 1 + MAX_KID + SALT_LENGTH + 4;
const MIN_CHUNK = 1024;
const MAX_CHUNK = 64 * 1024 * 1024;

export class ChunkedSealError extends Error {
    code: 'bad_format' | 'auth_failed' | 'truncated';
    constructor(code: ChunkedSealError['code'], message: string) {
        super(message);
        this.name = 'ChunkedSealError';
        this.code = code;
    }
}

export interface ChunkedHeader {
    kid: string;
    salt: Buffer;
    chunkSize: number;
    /** Bytes the header takes in the file. */
    length: number;
}

export interface ChunkedPlace {
    purpose: string;
    bindings: readonly Binding[];
}

type KeyFor = (kid: string) => Promise<Buffer | null> | Buffer | null;

function encodeHeader(kid: string, salt: Buffer, chunkSize: number): Buffer {
    const kidBytes = Buffer.from(kid, 'utf8');
    const size = Buffer.alloc(4);
    size.writeUInt32BE(chunkSize, 0);
    return Buffer.concat([CHUNKED_MAGIC, Buffer.from([kidBytes.length]), kidBytes, salt, size]);
}

/** Do these bytes start a chunked sealed file? Needs only the first four bytes. */
export function isChunkedSealed(head: Buffer | null | undefined): boolean {
    return !!head && head.length >= CHUNKED_MAGIC.length && head.subarray(0, CHUNKED_MAGIC.length).equals(CHUNKED_MAGIC);
}

/** The header at the start of `head`, or null while `head` is too short to hold all of it. Throws on a bad header. */
export function parseHeader(head: Buffer): ChunkedHeader | null {
    if (head.length < CHUNKED_MAGIC.length + 1) return null;
    if (!isChunkedSealed(head)) throw new ChunkedSealError('bad_format', 'not a chunked sealed file');
    const kidLength = head[CHUNKED_MAGIC.length] as number;
    if (kidLength < 1 || kidLength > MAX_KID) throw new ChunkedSealError('bad_format', 'the file names no valid key id');
    const length = CHUNKED_MAGIC.length + 1 + kidLength + SALT_LENGTH + 4;
    if (head.length < length) return null;
    const kidStart = CHUNKED_MAGIC.length + 1;
    const kid = head.subarray(kidStart, kidStart + kidLength).toString('utf8');
    if (!isKid(kid)) throw new ChunkedSealError('bad_format', 'the file names no valid key id');
    const salt = Buffer.from(head.subarray(kidStart + kidLength, kidStart + kidLength + SALT_LENGTH));
    const chunkSize = head.readUInt32BE(kidStart + kidLength + SALT_LENGTH);
    if (chunkSize < MIN_CHUNK || chunkSize > MAX_CHUNK) throw new ChunkedSealError('bad_format', 'the chunk size is out of range');
    return { kid, salt, chunkSize, length };
}

function fileKey(key: Buffer, header: Pick<ChunkedHeader, 'kid' | 'salt'>, purpose: string): Buffer {
    if (!Buffer.isBuffer(key) || key.length !== KEY_LENGTH) throw new TypeError('chunked seal: key must be a 32-byte Buffer');
    return Buffer.from(hkdfSync('sha256', key, header.salt, Buffer.from(`bf-chunked-v1|${purpose}|${header.kid}`, 'utf8'), KEY_LENGTH));
}

function ivOf(index: number): Buffer {
    const iv = Buffer.alloc(12);
    iv.writeBigUInt64BE(BigInt(index), 4);
    return iv;
}

function chunkAad(place: ChunkedPlace, header: Pick<ChunkedHeader, 'kid' | 'chunkSize'>, index: number, final: boolean): Buffer {
    // aadOf validates purpose, kid and bindings the same way the envelope does.
    const base = aadOf(place.purpose, header.kid, [header.chunkSize, ...place.bindings]);
    return Buffer.concat([Buffer.from('bf-chunked-v1|', 'utf8'), base, Buffer.from(`|${index}|${final ? 1 : 0}`, 'utf8')]);
}

function sealChunk(key: Buffer, aad: Buffer, index: number, plain: Buffer): Buffer {
    const cipher = createCipheriv('aes-256-gcm', key, ivOf(index), { authTagLength: TAG_LENGTH });
    cipher.setAAD(aad);
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

function openChunk(key: Buffer, aad: Buffer, index: number, sealed: Buffer): Buffer {
    if (sealed.length < TAG_LENGTH) throw new ChunkedSealError('truncated', 'a chunk ends before its tag');
    const decipher = createDecipheriv('aes-256-gcm', key, ivOf(index), { authTagLength: TAG_LENGTH });
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_LENGTH));
    try {
        return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_LENGTH)), decipher.final()]);
    } catch {
        throw new ChunkedSealError('auth_failed', `chunk ${index} does not open: another key, another place, a changed, reordered or cut-off file`);
    }
}

/** A stream that seals what is written to it. `key` and `kid`: the active version of the scope key. */
export function sealStream({ key, kid, purpose, bindings, chunkSize = DEFAULT_CHUNK_SIZE }: ChunkedPlace & { key: Buffer; kid: string; chunkSize?: number }): Transform {
    if (!isKid(kid)) throw new TypeError('chunked seal: kid must be a key id');
    if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK || chunkSize > MAX_CHUNK) throw new TypeError('chunked seal: chunk size out of range');
    const header = { kid, salt: randomBytes(SALT_LENGTH), chunkSize };
    const place = { purpose, bindings };
    const k = fileKey(key, header, purpose);
    let pending: Buffer[] = [];
    let pendingLength = 0;
    let index = 0;
    let headerSent = false;
    const take = (n: number): Buffer => {
        const all = pending.length === 1 ? (pending[0] as Buffer) : Buffer.concat(pending, pendingLength);
        const out = all.subarray(0, n);
        const rest = all.subarray(n);
        pending = rest.length ? [rest] : [];
        pendingLength = rest.length;
        return out;
    };
    const emitHeader = (t: Transform): void => {
        if (!headerSent) t.push(encodeHeader(kid, header.salt, chunkSize));
        headerSent = true;
    };
    return new Transform({
        transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
            try {
                emitHeader(this);
                pending.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
                pendingLength += chunk.length;
                // Keep at least one byte back: the final chunk is only known at the end.
                while (pendingLength > chunkSize) {
                    this.push(sealChunk(k, chunkAad(place, header, index, false), index, take(chunkSize)));
                    index += 1;
                }
                done();
            } catch (err) {
                done(err as Error);
            }
        },
        flush(done: TransformCallback) {
            try {
                emitHeader(this);
                this.push(sealChunk(k, chunkAad(place, header, index, true), index, take(pendingLength)));
                k.fill(0);
                done();
            } catch (err) {
                done(err as Error);
            }
        },
    });
}

/**
 * A stream that opens a chunked sealed file. Bytes that do not start with the magic pass through as they are (a file
 * from before). `keyFor(kid)` gives the scope key the header names.
 */
export function openStream({ keyFor, purpose, bindings }: ChunkedPlace & { keyFor: KeyFor }): Transform {
    const place = { purpose, bindings };
    let buf: Buffer = Buffer.alloc(0);
    let mode: 'probe' | 'plain' | 'sealed' = 'probe';
    let header: ChunkedHeader | null = null;
    let k: Buffer | null = null;
    let index = 0;
    const stored = (): number => (header as ChunkedHeader).chunkSize + TAG_LENGTH;

    async function start(): Promise<boolean> {
        if (buf.length < CHUNKED_MAGIC.length) return false;
        if (!isChunkedSealed(buf)) {
            mode = 'plain';
            return true;
        }
        const parsed = parseHeader(buf);
        if (!parsed) return false;
        const scopeKey = await keyFor(parsed.kid);
        if (!scopeKey) throw new ChunkedSealError('bad_format', `no key for ${parsed.kid}`);
        header = parsed;
        k = fileKey(scopeKey, parsed, purpose);
        buf = buf.subarray(parsed.length);
        mode = 'sealed';
        return true;
    }

    return new Transform({
        transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
            const input = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            if (mode === 'plain') {
                done(null, input);
                return;
            }
            buf = buf.length ? Buffer.concat([buf, input]) : input;
            (async () => {
                if (mode === 'probe' && !(await start())) return;
                if ((mode as string) === 'plain') {
                    const out = buf;
                    buf = Buffer.alloc(0);
                    this.push(out);
                    return;
                }
                // More than one stored chunk buffered: the first is not the last.
                while (buf.length > stored()) {
                    this.push(openChunk(k as Buffer, chunkAad(place, header as ChunkedHeader, index, false), index, buf.subarray(0, stored())));
                    buf = buf.subarray(stored());
                    index += 1;
                }
            })().then(() => done(), (err: Error) => done(err));
        },
        flush(done: TransformCallback) {
            (async () => {
                if (mode === 'probe') {
                    if (buf.length >= CHUNKED_MAGIC.length && isChunkedSealed(buf)) {
                        if (!(await start())) throw new ChunkedSealError('truncated', 'the file ends inside its header');
                    } else {
                        if (buf.length) this.push(buf);
                        return;
                    }
                }
                if (mode === 'plain') return;
                this.push(openChunk(k as Buffer, chunkAad(place, header as ChunkedHeader, index, true), index, buf));
                buf = Buffer.alloc(0);
                k?.fill(0);
            })().then(() => done(), (err: Error) => done(err));
        },
    });
}

/** The plaintext length of a chunked file of `storedLength` bytes with this header. */
export function plainLengthOf(header: ChunkedHeader, storedLength: number): number {
    const body = storedLength - header.length;
    const perChunk = header.chunkSize + TAG_LENGTH;
    if (body < TAG_LENGTH) throw new ChunkedSealError('truncated', 'the file has no final chunk');
    const chunks = Math.ceil(body / perChunk) || 1;
    // A body that is an exact multiple of a full stored chunk still ends with a chunk; an empty final chunk is TAG_LENGTH.
    return body - chunks * TAG_LENGTH;
}

export interface RangePlan {
    /** Stored bytes to fetch, inclusive. */
    storedStart: number;
    storedEnd: number;
    firstChunk: number;
    lastChunk: number;
    finalChunk: number;
    /** Bytes of the opened chunks to skip before the range starts. */
    skip: number;
    /** Bytes of the range. */
    length: number;
}

/** Which stored bytes a plaintext range [start, end] (inclusive) needs. */
export function planRange(header: ChunkedHeader, storedLength: number, start: number, end: number): RangePlan {
    const plain = plainLengthOf(header, storedLength);
    const perChunk = header.chunkSize + TAG_LENGTH;
    const finalChunk = Math.max(0, Math.ceil(plain / header.chunkSize) - 1);
    const last = Math.min(end, plain - 1);
    const firstChunk = Math.floor(start / header.chunkSize);
    const lastChunk = Math.min(finalChunk, Math.floor(last / header.chunkSize));
    return {
        storedStart: header.length + firstChunk * perChunk,
        storedEnd: Math.min(storedLength - 1, header.length + (lastChunk + 1) * perChunk - 1),
        firstChunk, lastChunk, finalChunk,
        skip: start - firstChunk * header.chunkSize,
        length: Math.max(0, last - start + 1),
    };
}

/**
 * Open the stored bytes of a range plan (from `planRange`) and hand out exactly the plaintext range. The stored
 * bytes start at a chunk boundary, so the chunks are opened by index; the final flag comes from the plan.
 */
export function openRangeStream({ key, header, plan, purpose, bindings }: ChunkedPlace & { key: Buffer; header: ChunkedHeader; plan: RangePlan }): Transform {
    const place = { purpose, bindings };
    const k = fileKey(key, header, purpose);
    const perChunk = header.chunkSize + TAG_LENGTH;
    let buf: Buffer = Buffer.alloc(0);
    let index = plan.firstChunk;
    let skip = plan.skip;
    let left = plan.length;
    const emit = (t: Transform, sealed: Buffer): void => {
        const plain = openChunk(k, chunkAad(place, header, index, index === plan.finalChunk), index, sealed);
        index += 1;
        const from = Math.min(skip, plain.length);
        skip -= from;
        const piece = plain.subarray(from, from + left);
        left -= piece.length;
        if (piece.length) t.push(piece);
    };
    return new Transform({
        transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
            try {
                buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
                // The final chunk is opened in flush: only there is it certain nothing follows.
                while (buf.length >= perChunk && index <= plan.lastChunk && index < plan.finalChunk) {
                    emit(this, buf.subarray(0, perChunk));
                    buf = buf.subarray(perChunk);
                }
                done();
            } catch (err) {
                done(err as Error);
            }
        },
        flush(done: TransformCallback) {
            try {
                if (index <= plan.lastChunk) emit(this, buf);
                if (index <= plan.lastChunk || left > 0) throw new ChunkedSealError('truncated', 'the file ends before the range');
                k.fill(0);
                done();
            } catch (err) {
                done(err as Error);
            }
        },
    });
}
