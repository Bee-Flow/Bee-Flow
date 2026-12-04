import { describe, expect, it, vi } from 'vitest';
import { parseSseStream } from './sseStream';

const enc = new TextEncoder();

/** A Response-like whose body yields the given chunks; `cancel` is observable. */
function responseOf(chunks: string[]) {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
            // Left open when a test throws mid-way, so a cancel is what ends it.
        },
        cancel,
    });
    return { response: { body } as unknown as Response, cancel, close: () => body };
}

function closedResponse(chunks: string[]) {
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
            controller.close();
        },
    });
    return { body } as unknown as Response;
}

describe('parseSseStream', () => {
    it('hands over each data frame as parsed JSON, whatever the chunking', async () => {
        const seen: unknown[] = [];
        await parseSseStream(closedResponse(['data: {"type":"te', 'xt","text":"a"}\n\ndata: {"type":"done"}\n\n']), (e) => seen.push(e));
        expect(seen).toEqual([{ type: 'text', text: 'a' }, { type: 'done' }]);
    });

    it('accepts CRLF framing', async () => {
        const seen: unknown[] = [];
        await parseSseStream(closedResponse(['data: {"n":1}\r\n\r\ndata: {"n":2}\r\n\r\n']), (e) => seen.push(e));
        expect(seen).toEqual([{ n: 1 }, { n: 2 }]);
    });

    it('delivers a last frame the body ended without a blank line (the terminal result)', async () => {
        const seen: unknown[] = [];
        await parseSseStream(closedResponse(['data: {"type":"ping"}\n\ndata: {"type":"result","ok":true}']), (e) => seen.push(e));
        expect(seen).toEqual([{ type: 'ping' }, { type: 'result', ok: true }]);
    });

    it('skips a frame that is not JSON and a frame without data', async () => {
        const seen: unknown[] = [];
        await parseSseStream(closedResponse([': keep-alive\n\ndata: nope\n\ndata: {"ok":1}\n\n']), (e) => seen.push(e));
        expect(seen).toEqual([{ ok: 1 }]);
    });

    it('cancels the reader and rethrows when the handler throws', async () => {
        const { response, cancel } = responseOf(['data: {"type":"error","error":"boom"}\n\n']);
        await expect(parseSseStream(response, () => { throw new Error('boom'); })).rejects.toThrow('boom');
        await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
    });
});
