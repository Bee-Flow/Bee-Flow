/**
 * Meeting recordings are stored sealed: the copy in saved-recordings/ on this pod and the durable copy in object
 * storage are the same bytes, a chunked sealed file (security/chunkedSeal.mts) under the organisation's scope key
 * (`o`; a note without an organisation uses its owner's key, `ud`). Chunked because a recording can be 500 MB: it is
 * sealed and opened as a stream, and a byte range (the player seeks) opens only the chunks it covers.
 *
 *   purpose  meeting.audio
 *   bound to [the saved file's basename]   (the object key is saved-recordings/<basename>, so both copies open)
 *
 * The transcription engine needs the recording in clear: `openToTemp` writes it to a scratch file that the caller's
 * cleanup deletes as soon as the run is done. A recording stored before this module (in clear) reads as it is, and
 * `sealFileInPlace` seals it (migrations/meeting-audio-seal-2026-12.js).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline as pipelineCb, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isChunkedSealed, MAX_HEADER_LENGTH, parseHeader, plainLengthOf, planRange } from '../../security/chunkedSeal.mts';
import { openRangeForScope, openStreamForScope, sealStreamForScope } from '../../security/scopeChunkedSeal.mts';
import type { ScopeTarget } from '../../security/scopeSeal.mts';

export const AUDIO_PURPOSE = 'meeting.audio';

/** The key a recording is sealed under: its organisation's, or its owner's for a note without one. */
export function audioScope({ orgId, userId }: { orgId?: string | null; userId?: string | null }): ScopeTarget {
    if (orgId) return { type: 'o', id: orgId, orgId };
    if (!userId) throw new TypeError('sealed audio: a recording needs an organisation or an owner');
    return { type: 'ud', id: userId };
}

const placeOf = (basename: string) => ({ purpose: AUDIO_PURPOSE, bindings: [path.basename(basename)] });

async function headOf(file: string): Promise<Buffer> {
    const handle = await fs.promises.open(file, 'r');
    try {
        const buf = Buffer.alloc(MAX_HEADER_LENGTH);
        const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
        return buf.subarray(0, bytesRead);
    } finally {
        await handle.close();
    }
}

/** Is the file at `file` a sealed recording? */
export async function isSealedFile(file: string): Promise<boolean> {
    return isChunkedSealed(await headOf(file));
}

/**
 * Seal `src` into `dest` (atomically, through a `.part` file). `basename`: the saved file's name, which the sealed
 * bytes are bound to. Refuses (scope_automations_off) rather than write the recording in clear.
 */
export async function sealFileTo(src: string, dest: string, scope: ScopeTarget, basename: string): Promise<void> {
    const sealer = await sealStreamForScope(scope, placeOf(basename));
    const part = `${dest}.${randomUUID()}.part`;
    try {
        await fs.promises.mkdir(path.dirname(dest), { recursive: true });
        await pipeline(fs.createReadStream(src), sealer, fs.createWriteStream(part));
        await fs.promises.rename(part, dest);
    } catch (err) {
        await fs.promises.unlink(part).catch(() => {});
        throw err;
    }
}

/** Seal a recording stored in clear where it lies. Returns false when it was sealed already. */
export async function sealFileInPlace(file: string, scope: ScopeTarget, basename: string = path.basename(file)): Promise<boolean> {
    if (await isSealedFile(file)) return false;
    await sealFileTo(file, file, scope, basename);
    return true;
}

/**
 * The recording at `file` in clear, for the transcription engine: a sealed file is opened into a scratch file that
 * `cleanup` deletes; a file in clear is handed out as it is (cleanup does nothing).
 */
export async function openToTemp(file: string, basename: string, scratchDir: string = os.tmpdir()): Promise<{ path: string; cleanup: () => void }> {
    if (!(await isSealedFile(file))) return { path: file, cleanup: () => {} };
    await fs.promises.mkdir(scratchDir, { recursive: true });
    const dest = path.join(scratchDir, `audio-${randomUUID()}${path.extname(basename)}`);
    const cleanup = (): void => {
        try { fs.unlinkSync(dest); } catch { /* already gone */ }
    };
    try {
        await pipeline(fs.createReadStream(file), openStreamForScope(placeOf(basename)), fs.createWriteStream(dest, { mode: 0o600 }));
    } catch (err) {
        cleanup();
        throw err;
    }
    return { path: dest, cleanup };
}

/** Where the stored bytes of a recording come from: a local file or an object. `read()` without a range: all. */
export interface StoredAudio {
    storedLength: number;
    read: (start?: number, end?: number) => Promise<Readable>;
}

export interface AudioView {
    /** The length of the recording a player sees. */
    total: number;
    sealed: boolean;
    /** The recording, or one byte range of it (inclusive), in clear. */
    open: (range: { start: number; end: number } | null) => Promise<{ stream: Readable; length: number }>;
}

async function readAll(stream: Readable): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const chunk of stream) parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    return Buffer.concat(parts);
}

/** Pipe `from` through `through`, the error of either ending up on the stream handed out. */
function piped(from: Readable, through: NodeJS.ReadWriteStream): Readable {
    return pipelineCb(from, through, () => {}) as unknown as Readable;
}

/** A view on a stored recording for playback: its length in clear, and its bytes or a range of them in clear. */
export async function viewStoredAudio(stored: StoredAudio, basename: string): Promise<AudioView> {
    const head = stored.storedLength >= 4 ? await readAll(await stored.read(0, Math.min(stored.storedLength, MAX_HEADER_LENGTH) - 1)) : Buffer.alloc(0);
    if (!isChunkedSealed(head)) {
        return {
            total: stored.storedLength,
            sealed: false,
            open: async (range) => ({
                stream: range ? await stored.read(range.start, range.end) : await stored.read(),
                length: range ? range.end - range.start + 1 : stored.storedLength,
            }),
        };
    }
    const header = parseHeader(head);
    if (!header) throw new Error('sealed audio: the header is cut off');
    const total = plainLengthOf(header, stored.storedLength);
    const place = placeOf(basename);
    return {
        total,
        sealed: true,
        open: async (range) => {
            if (!range) return { stream: piped(await stored.read(), openStreamForScope(place)), length: total };
            const plan = planRange(header, stored.storedLength, range.start, range.end);
            const opener = await openRangeForScope(header, plan, place);
            return { stream: piped(await stored.read(plan.storedStart, plan.storedEnd), opener), length: plan.length };
        },
    };
}

/** The stored bytes of a local file. */
export async function localStoredAudio(file: string): Promise<StoredAudio> {
    const { size } = await fs.promises.stat(file);
    return {
        storedLength: size,
        read: async (start, end) => fs.createReadStream(file, start === undefined ? {} : { start, end }),
    };
}
