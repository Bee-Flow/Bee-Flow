// What a file's miniature in a grid is made of, asked from the same previews the file panel shows
// (GET /api/file-previews, ./filePreviews.ts), but ahead of need: `priority=background`, so whoever opens a file is
// served first. A workbook gives its first rows (part=grid), any other file its PDF (part=pdf), asked again while
// the converter says it is on its way. A few miniatures are asked at a time; the rest wait their turn.
import type { GridWindow } from './filePreviews';
import { nextPreviewWait } from './filePreviews';
import { apiFetch } from '../typedRequest';

/** Miniatures asked at once. */
const AT_ONCE = 3;
/** How often a miniature asks again while its PDF is on its way (about a minute and a half in all). */
const MAX_TRIES = 30;
/** The first rows and columns a workbook's miniature shows. */
export const TILE_ROWS = 10;
export const TILE_COLUMNS = 4;

let running = 0;
const queue: Array<() => void> = [];

/** Run `job` once one of the few places is free. */
async function inTurn<T>(job: () => Promise<T>): Promise<T> {
    if (running >= AT_ONCE) await new Promise<void>((go) => { queue.push(go); });
    running += 1;
    try {
        return await job();
    } finally {
        running -= 1;
        queue.shift()?.();
    }
}

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((done, fail) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); fail(signal.reason); }, { once: true });
});

/** A stored file's PDF for a miniature; null when there is none (no converter, a refusal, it took too long). */
export function tilePdf(file: string, signal?: AbortSignal): Promise<Blob | null> {
    return inTurn(async () => {
        for (let tries = 1; tries <= MAX_TRIES; tries += 1) {
            const res = await apiFetch('GET /api/file-previews', { query: { file, part: 'pdf', priority: 'background' }, init: { signal } });
            if (res.ok && res.status !== 202) return res.blob();
            if (res.status !== 202) return null;
            const body = await res.json().catch(() => null) as { retryAfterMs?: unknown } | null;
            const hint = typeof body?.retryAfterMs === 'number' ? body.retryAfterMs : 3000;
            await pause(nextPreviewWait(tries, hint), signal);
        }
        return null;
    });
}

/** A workbook's first rows as text, TILE_ROWS by TILE_COLUMNS; null when it cannot be read here. */
export function tileRows(file: string, signal?: AbortSignal): Promise<string[][] | null> {
    return inTurn(async () => {
        const res = await apiFetch('GET /api/file-previews', { query: { file, part: 'grid', rowsFrom: 1, rowsTo: TILE_ROWS }, init: { signal } });
        if (!res.ok) return null;
        const grid = await res.json() as GridWindow;
        const rows = Array.from({ length: TILE_ROWS }, () => Array.from({ length: TILE_COLUMNS }, () => ''));
        for (const line of grid.rows ?? []) {
            for (const cell of line.cells) {
                if (line.row <= TILE_ROWS && cell.column <= TILE_COLUMNS) rows[line.row - 1][cell.column - 1] = cell.text;
            }
        }
        return rows;
    });
}
