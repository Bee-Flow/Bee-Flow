/**
 * The PDF rendition of a stored file (`GET /api/file-previews?part=pdf`).
 *
 * The server answers the PDF (200), "on its way" (202 with `retryAfterMs`: ask
 * again), "nothing here can make one" (503 `renderer_unavailable`, or 415 for a
 * kind of file it never previews), or fails. The first three are normal states,
 * so they are answers here and not errors; anything else throws like any other
 * request. The PDF is written to the session's cache folder (it is the person's
 * own document and must not outlive the sign-in) and its address on disk is
 * what the phone's PDF viewer is given.
 */

import { fetch as expoFetch } from 'expo/fetch';
import { File } from 'expo-file-system';

import { authHeaders, errorFromResponse } from './client';
import { safeFileName, writeBody } from './downloadFile';
import { apiUrl } from './server';
import { sessionCacheDir } from './sessionCache';

export type PdfPreview =
    | { kind: 'ready'; uri: string }
    | { kind: 'waiting'; retryAfterMs: number }
    | { kind: 'unavailable' };

const DEFAULT_WAIT_MS = 3000;

/** A short, stable tag of a storage key: two versions of one file must not share a cached rendition. */
function tagOf(text: string): string {
    let h = 5381;
    for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return h.toString(36);
}

/** The name the rendition of `storageKey` is cached under. */
export function previewCacheName(storageKey: string, fileName: string): string {
    const stem = fileName.replace(/\.[a-z0-9]{1,5}$/i, '');
    return safeFileName(`${stem.slice(0, 60)}-${tagOf(storageKey)}.pdf`, 'preview.pdf');
}

/** One ask for the PDF of a stored file. */
export async function fetchPdfPreview(storageKey: string, fileName: string, signal?: AbortSignal): Promise<PdfPreview> {
    const dir = sessionCacheDir();
    const name = previewCacheName(storageKey, fileName);
    const target = new File(dir, name);
    if (target.exists && (target.size ?? 0) > 0) return { kind: 'ready', uri: target.uri };

    const path = `/api/file-previews?${new URLSearchParams({ file: storageKey, part: 'pdf' }).toString()}`;
    const res = await expoFetch(apiUrl(path), { method: 'GET', credentials: 'include', headers: authHeaders(), signal });
    if (res.status === 202) {
        const body = (await res.json().catch(() => null)) as { retryAfterMs?: unknown } | null;
        const wait = body?.retryAfterMs;
        return { kind: 'waiting', retryAfterMs: typeof wait === 'number' && Number.isFinite(wait) && wait > 0 ? wait : DEFAULT_WAIT_MS };
    }
    if (res.status === 503 || res.status === 415) return { kind: 'unavailable' };
    if (!res.ok) throw await errorFromResponse(path, res);

    const part = new File(dir, `${name}.part`);
    part.create({ overwrite: true, intermediates: true });
    try {
        await writeBody(part, res);
    } catch (err) {
        if (part.exists) part.delete();
        throw err;
    }
    if (target.exists) target.delete();
    part.moveSync(target);
    return { kind: 'ready', uri: target.uri };
}
