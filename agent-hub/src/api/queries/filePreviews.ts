// The file panel beside the chat: the only place that knows the wire contract of
//   GET  /api/file-previews?file=<key>&part=pdf|map
//   POST /api/file-previews/restore { file, conversationId }
// (server/routes/filePreviews.mts).
//
// part=pdf answers the PDF (200), "on its way" (202 with retryAfterMs: asked again after that),
// "nothing here can make one" (503 renderer_unavailable, and 415 for a kind of file it never
// previews), or fails. part=map answers the hit map; only a presentation is selectable.
import { useQuery } from '@tanstack/react-query';
import { apiFetch, apiJson } from '../typedRequest';

/** What can be selected on the pages of a file: per page the objects, boxes as fractions of the page. */
export type Box = [number, number, number, number];

export interface HitObject {
    ref: string;
    kind: string;
    role: string;
    label: string;
    box: Box;
    z: number;
}

export interface HitPage {
    /** The page of the rendered PDF (hidden slides have none). */
    page: number | null;
    slide: number;
    hidden: boolean;
    aspect: number;
    objects: HitObject[];
}

export interface HitMap {
    selectable: boolean;
    pages: HitPage[];
}

export type PreviewAnswer =
    | { kind: 'ready'; blob: Blob }
    | { kind: 'waiting'; retryAfterMs: number }
    | { kind: 'unavailable' };

const MIN_WAIT_MS = 500;
const MAX_WAIT_MS = 15_000;

const waitOf = (raw: unknown): number => {
    const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : 2000;
    return Math.min(MAX_WAIT_MS, Math.max(MIN_WAIT_MS, n));
};

/** One ask for the PDF of a stored file. A failure other than "no renderer" throws. */
async function fetchFilePreview(key: string): Promise<PreviewAnswer> {
    const res = await apiFetch('GET /api/file-previews', { query: { file: key, part: 'pdf' } });
    if (res.status === 202) {
        const body = await res.json().catch(() => null) as { retryAfterMs?: unknown } | null;
        return { kind: 'waiting', retryAfterMs: waitOf(body?.retryAfterMs) };
    }
    if (res.status === 503 || res.status === 415) return { kind: 'unavailable' };
    if (!res.ok) throw new Error(`preview ${res.status}`);
    return { kind: 'ready', blob: await res.blob() };
}

/** The hit map of a stored file; an empty, unselectable map when it has none. */
async function fetchFileHitMap(key: string): Promise<HitMap> {
    const map = await apiJson<'GET /api/file-previews', { selectable?: unknown; pages?: unknown }>('GET /api/file-previews', { query: { file: key, part: 'map' } });
    return { selectable: map?.selectable === true, pages: Array.isArray(map?.pages) ? map.pages as HitMap['pages'] : [] };
}

export const filePreviewKeys = {
    pdf: (key: string) => ['file-preview', 'pdf', key] as const,
    map: (key: string) => ['file-preview', 'map', key] as const,
};

/** The PDF of a stored file, asked again while the server says it is on its way. */
export function useFilePreview(key: string | null) {
    return useQuery<PreviewAnswer, Error>({
        queryKey: filePreviewKeys.pdf(key ?? ''),
        queryFn: () => fetchFilePreview(key as string),
        enabled: !!key,
        staleTime: Infinity,
        retry: false,
        refetchInterval: (query) => (query.state.data?.kind === 'waiting' ? query.state.data.retryAfterMs : false),
    });
}

/** What can be selected on the pages of a stored file. */
export function useFileHitMap(key: string | null, enabled: boolean) {
    return useQuery<HitMap, Error>({
        queryKey: filePreviewKeys.map(key ?? ''),
        queryFn: () => fetchFileHitMap(key as string),
        enabled: !!key && enabled,
        staleTime: Infinity,
        retry: false,
    });
}

/** Store an older version again as the newest; the server puts it in the chat and answers with that message. */
export async function restoreFileVersion(key: string, conversationId: string): Promise<{ card: Record<string, unknown>; message: Record<string, unknown> }> {
    return apiJson<'POST /api/file-previews/restore', { card: Record<string, unknown>; message: Record<string, unknown> }>('POST /api/file-previews/restore', { body: { file: key, conversationId } });
}
