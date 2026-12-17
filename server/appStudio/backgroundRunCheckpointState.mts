/**
 * A small receipt stays a normal version 1 pause. Larger receipts, which used
 * to be rejected, may fit the same row budget after compression. Keep the two
 * fields the stale-worker and retention queries read outside the private body.
 * The raw ceiling bounds both work on a step and expansion on a later worker.
 */
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { readPausedRecord } from './backgroundRunDurable.mts';
import type { PausedRecord } from './backgroundRunDurable.mts';
import type { BackgroundLimits } from './backgroundRunPolicy.mts';
import type { Obj } from './sequenceWalkTypes.mts';

const compress = promisify(gzip);
const expand = promisify(gunzip);
const MAX_RAW_BYTES = 4 * 1024 * 1024;

/** The byte limit applies to the whole serialized envelope, including base64. Zero still means unlimited. */
export async function checkpointState(record: PausedRecord, limits: BackgroundLimits): Promise<Obj | null> {
    const max = limits.pauseStateMaxBytes;
    const meta = { checkpoint: 'saved', recoveryMaxMs: limits.maxPauseMs };
    const state = { ...meta, ...record };
    if (!max) return state;
    const json = JSON.stringify(state);
    const bytes = Buffer.byteLength(json);
    if (bytes <= max) return state;
    if (bytes > MAX_RAW_BYTES) return null;
    const gzip = (await compress(json, { level: 1 })).toString('base64');
    const packed = { ...meta, v: 2, bytes, gzip };
    return Buffer.byteLength(JSON.stringify(packed)) <= max ? packed : null;
}

/** Never try to walk damaged or unrecognised data. The normal lost-state path ends the claimed run. */
export async function readRunState(state: Obj): Promise<PausedRecord | null> {
    if (state.v !== 2) return readPausedRecord(state);
    const { bytes, gzip } = state;
    if (state.checkpoint !== 'saved' || typeof gzip !== 'string' || gzip.length > MAX_RAW_BYTES ||
        typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1 || bytes > MAX_RAW_BYTES) return null;
    try {
        const packed = Buffer.from(gzip, 'base64');
        if (packed.toString('base64') !== gzip) return null;
        const json = await expand(packed, { maxOutputLength: bytes });
        if (json.length !== bytes) return null;
        const record = JSON.parse(json.toString('utf8')) as Obj;
        if (record.checkpoint !== 'saved' || record.recoveryMaxMs !== state.recoveryMaxMs) return null;
        return readPausedRecord(record);
    } catch {
        return null;
    }
}
