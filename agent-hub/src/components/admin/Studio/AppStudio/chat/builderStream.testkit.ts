export const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const enc = new TextEncoder();

/** SSE body that emits `first`, waits for release(), then emits `second`. */
export function gatedStream(first: string[], second: string[]) {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const stream = new ReadableStream({
        async start(controller) {
            controller.enqueue(enc.encode(first.join('')));
            await gate;
            controller.enqueue(enc.encode(second.join('')));
            controller.close();
        },
    });
    return { stream, release: () => release() };
}

export function sseResponse(events: string[]) {
    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue(enc.encode(events.join('')));
            controller.close();
        },
    });
    return { ok: true, status: 200, body: stream };
}
