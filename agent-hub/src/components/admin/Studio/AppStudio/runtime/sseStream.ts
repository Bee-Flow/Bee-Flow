import { readEventStream } from '@/api/readEventStream';

/**
 * App Studio runtime — shared SSE-over-POST reader.
 *
 * The App Studio server streams with `data:`-only frames (no `event:` names —
 * see routes/studioAppsRun.js /ai/chat and routes/studioAppBrowse.js): each
 * frame is one JSON object carrying its own `type`. This is the single
 * client-side counterpart, used by AppAiChat and the ai_browse step runner.
 * The framing itself (CRLF, a `data:` line split across reads, a last frame
 * the body ended without a blank line, unparseable frames skipped rather than
 * fatal) is the shared `readEventStream`'s, so it cannot drift from the other
 * streamed endpoints.
 *
 * @param response — a fetch Response whose body is the SSE stream
 * @param onEvent — called once per parsed JSON frame. Throwing from it stops
 *   the read (the reader is cancelled) and rethrows to the caller; that is how
 *   AppAiChat turns an {type:'error'} frame into a thrown error.
 */
export async function parseSseStream<E = unknown>(response: Response, onEvent: (evt: E) => void) {
    for await (const { data } of readEventStream<E>(response)) onEvent(data);
}
