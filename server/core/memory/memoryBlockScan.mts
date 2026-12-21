/**
 * The detector's view of a memory block, one note at a time.
 *
 * A chat turn puts the same block in front of the detector again and again:
 * the fixed sentences of the `<memories>` block, the user's account lines, and
 * a selection of stored notes that differs a little from turn to turn. Scanned
 * as one text, a single different note makes the whole block a new text, so
 * every turn pays for all of it.
 *
 * Here the block is cut into pieces that are each scanned, and remembered, on
 * their own:
 *
 *   - inside `<memories>…</memories>` every note line (`- …`) is one piece,
 *     scanned without its list marker;
 *   - every other run of lines inside the block (the opening sentences, a
 *     section heading, the closing hint) is one piece;
 *   - the text in front of the block and the text behind it are one piece each.
 *
 * A text without a `<memories>` block is one piece: free text keeps its lines
 * together, because a name or an address may run over a line break there. A
 * note cannot: the block writer folds every note onto one line
 * (stores/memoryPrompt.js).
 *
 * A turn then pays only for the notes it has not seen before. The answer for a
 * note no longer depends on which notes happen to stand next to it.
 *
 * What is remembered: per piece the spans the detector found (offset, length,
 * category, score), addressed by a hash of the piece. Neither the piece nor
 * the found value is kept; the value is cut from the text again on a hit.
 * Only an answer that names the engine that gave it is kept, and it is used
 * only while that engine still answers for the same category list, so a guard
 * that changed (model, patterns, tier) is asked again.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { info: (msg: string) => void };
const { cacheKey } = nodeRequire('../privacy/piiDetection/scanCache') as {
    cacheKey: (channel: string, text: string, enabledCategories: string[] | null, confidenceThreshold: number) => string;
};

export interface MemorySpan {
    category: string;
    text?: string;
    offset?: number;
    length?: number;
    [field: string]: unknown;
}

export interface MemoryScanResult {
    hasPii?: boolean;
    entities?: MemorySpan[];
    degraded?: boolean;
    degradedReason?: string | null;
    engineFingerprint?: string | null;
    [field: string]: unknown;
}

/** The answer for a whole block: every field is always there. */
export interface MemoryBlockScan {
    hasPii: boolean;
    entities: MemorySpan[];
    degraded: boolean;
    degradedReason: string | null;
    engineFingerprint: string | null;
}

export type DetectPii = (text: string, enabledCategories: string[] | null, confidenceThreshold: number) => Promise<MemoryScanResult | null | undefined>;

export interface MemoryPiece {
    /** Where the piece starts in the block. */
    offset: number;
    text: string;
    note: boolean;
}

const OPEN_TAG = '<memories>';
const CLOSE_TAG = '</memories>';
const NOTE_MARKER = '- ';

/** How long a piece's answer is kept, in seconds. 0 keeps nothing. */
const TTL_SECONDS = envInt('PII_MEMORY_SCAN_CACHE_SECONDS', 8 * 60 * 60, { min: 0 });
/** How many answers are kept. 0 is no limit. */
const MAX_ENTRIES = envInt('PII_MEMORY_SCAN_CACHE_MAX', 5000, { min: 0 });
/** Pieces of one block that wait for, or are at, the detector at the same time. */
const PIECES_IN_FLIGHT = 2;

interface StoredSpan {
    span: MemorySpan;
    /** The value is the slice of the piece and is not kept. */
    cut: boolean;
}
interface Entry {
    spans: StoredSpan[];
    engine: string;
    storedAt: number;
}

const entries = new Map<string, Entry>();
/** The engine that last answered for a category list and threshold. */
const engineByScope = new Map<string, string>();

/** Test seam: the kept answers are module state. */
export function _resetMemoryScanCache(): void {
    entries.clear();
    engineByScope.clear();
}

function trimmedPiece(text: string, start: number, end: number): MemoryPiece | null {
    const raw = text.slice(start, end);
    const body = raw.trim();
    if (!body) return null;
    return { offset: start + (raw.length - raw.trimStart().length), text: body, note: false };
}

/**
 * Cut a block into the pieces described at the top of this file. Every piece
 * is a literal slice: `block.slice(p.offset, p.offset + p.text.length) === p.text`.
 */
export function splitMemoryBlock(block: string): MemoryPiece[] {
    const openAt = block.indexOf(OPEN_TAG);
    if (openAt < 0) {
        const whole = trimmedPiece(block, 0, block.length);
        return whole ? [whole] : [];
    }
    const lastClose = block.lastIndexOf(CLOSE_TAG);
    const closeAt = lastClose > openAt ? lastClose : block.length;
    const pieces: MemoryPiece[] = [];
    let runStart = -1;
    let runEnd = -1;
    const flush = (): void => {
        if (runStart >= 0) {
            const piece = trimmedPiece(block, runStart, runEnd);
            if (piece) pieces.push(piece);
        }
        runStart = -1;
    };
    let pos = 0;
    for (const line of block.split('\n')) {
        const end = pos + line.length;
        // The block's first line starts a piece of its own, so what stands in
        // front of the block never shares a piece with its opening sentences.
        if (pos <= openAt && openAt < end) flush();
        const inside = pos >= openAt && pos < closeAt;
        if (inside && line.startsWith(NOTE_MARKER) && line.slice(NOTE_MARKER.length).trim()) {
            flush();
            pieces.push({ offset: pos + NOTE_MARKER.length, text: line.slice(NOTE_MARKER.length), note: true });
        } else {
            if (runStart < 0) runStart = pos;
            runEnd = end;
            if (pos <= closeAt && closeAt < end) flush();
        }
        pos = end + 1;
    }
    flush();
    return pieces;
}

function recall(key: string, scope: string, piece: string): MemorySpan[] | null {
    const entry = entries.get(key);
    if (!entry) return null;
    if (Date.now() - entry.storedAt > TTL_SECONDS * 1000 || entry.engine !== engineByScope.get(scope)) {
        entries.delete(key);
        return null;
    }
    entries.delete(key);
    entries.set(key, entry);
    return entry.spans.map(({ span, cut }) => (cut
        ? { ...span, text: piece.slice(Number(span.offset), Number(span.offset) + Number(span.length)) }
        : { ...span }));
}

function remember(key: string, scope: string, piece: string, result: MemoryScanResult): void {
    const engine = result.engineFingerprint;
    if (!engine || result.degraded || result.guardAbsent) return;
    // A different engine answers now: what the previous one said is no longer
    // served (recall compares), and goes when its key is asked for again.
    engineByScope.set(scope, engine);
    if (TTL_SECONDS === 0) return;
    const spans = (result.entities || []).map((e): StoredSpan => {
        const cut = typeof e.offset === 'number' && typeof e.length === 'number'
            && piece.slice(e.offset, e.offset + e.length) === e.text;
        if (!cut) return { span: { ...e }, cut: false };
        const span: MemorySpan = { ...e };
        delete span.text;
        return { span, cut: true };
    });
    if (MAX_ENTRIES > 0 && entries.size >= MAX_ENTRIES && !entries.has(key)) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
    }
    entries.delete(key);
    entries.set(key, { spans, engine, storedAt: Date.now() });
}

interface Tally {
    scanned: number;
    absent: boolean;
    degradedReason: string | null;
    engine: string | null;
}

/**
 * Scan a memory block piece by piece and answer in the block's own offsets,
 * in the shape `detectPii` answers a whole text with.
 *
 * null when the detector is not installed (the first piece that says so ends
 * the scan). A piece the detector could not scan makes the answer `degraded`;
 * the spans of the pieces that were scanned are still in it, and that piece is
 * asked again next time.
 */
export async function scanMemoryBlock(
    block: string,
    enabledCategories: string[] | null,
    confidenceThreshold: number,
    detectPii: DetectPii,
): Promise<MemoryBlockScan | null> {
    const startedAt = Date.now();
    const pieces = splitMemoryBlock(block);
    const scope = cacheKey('memory', '', enabledCategories, confidenceThreshold);
    const found: MemorySpan[][] = pieces.map(() => []);
    const tally: Tally = { scanned: 0, absent: false, degradedReason: null, engine: null };
    // A piece that stands in the block twice is asked once.
    const asked = new Map<string, Promise<MemorySpan[] | null>>();

    const scanPiece = async (key: string, piece: string): Promise<MemorySpan[] | null> => {
        const kept = recall(key, scope, piece);
        if (kept) return kept;
        tally.scanned += 1;
        const result = await detectPii(piece, enabledCategories, confidenceThreshold);
        if (!result) return null;
        if (result.guardAbsent || result.degraded) {
            tally.degradedReason = tally.degradedReason || result.degradedReason || 'degraded';
        }
        if (result.engineFingerprint) tally.engine = result.engineFingerprint;
        remember(key, scope, piece, result);
        return (result.entities || []).map((e) => ({ ...e }));
    };

    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < pieces.length && !tally.absent) {
            const index = next;
            next += 1;
            const piece = pieces[index]!;
            const key = cacheKey('memory', piece.text, enabledCategories, confidenceThreshold);
            let pending = asked.get(key);
            if (!pending) {
                pending = scanPiece(key, piece.text);
                asked.set(key, pending);
            }
            const spans = await pending;
            if (spans === null) {
                tally.absent = true;
                return;
            }
            found[index] = spans.map((e) => (typeof e.offset === 'number' ? { ...e, offset: e.offset + piece.offset } : { ...e }));
        }
    };
    await Promise.all(Array.from({ length: Math.min(PIECES_IN_FLIGHT, pieces.length) }, worker));
    if (tally.absent) return null;

    const entities = found.flat();
    log.info(`[ScrubMemory] memory.scan ms=${Date.now() - startedAt} chars=${block.length} pieces=${pieces.length} `
        + `scanned=${tally.scanned} degraded=${tally.degradedReason !== null}`);
    return {
        hasPii: entities.length > 0,
        entities,
        degraded: tally.degradedReason !== null,
        degradedReason: tally.degradedReason,
        engineFingerprint: tally.engine,
    };
}
