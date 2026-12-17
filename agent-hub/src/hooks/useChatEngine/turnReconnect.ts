import { readEventStream } from '../../api/readEventStream';
import { control } from '../../api/directChatControl';
import { logger } from '../../utils/logger';
import type { SseEventData } from './types';

type Packet = { event: string; data: SseEventData };
type Cursor = { token?: string; after: number; terminal: boolean };
const delays = [250, 500, 1000, 2000, 3000, 4000, 5000, 6000];

export class TurnDisconnected extends Error {}

function wait(ms: number, signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<void>(resolve => {
        const timer = setTimeout(finish, ms);
        function finish() {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
        }
        signal.addEventListener('abort', finish, { once: true });
    });
}

function isFrame(data: unknown): data is Packet & { seq: number } {
    return !!data && typeof data === 'object' && 'seq' in data && Number.isSafeInteger(data.seq)
        && 'event' in data && typeof data.event === 'string' && 'data' in data;
}

function unpack(cursor: Cursor, packet: Packet): Packet | undefined {
    if (packet.event === 'turn_ready') {
        const { token } = packet.data as { token?: string };
        if (typeof token === 'string' && token.length === 64) cursor.token = token;
        return;
    }
    if (!cursor.token) return packet;
    if (packet.event === 'turn_end') {
        cursor.terminal = true;
        if ('gap' in packet.data && packet.data.gap) throw new TurnDisconnected();
        return;
    }
    if (packet.event !== 'turn_frame') return packet;
    const frame = packet.data;
    if (!isFrame(frame)) throw new TurnDisconnected();
    if (frame.seq <= cursor.after) return;
    if (frame.seq !== cursor.after + 1) throw new TurnDisconnected();
    cursor.after = frame.seq;
    if (frame.event === 'done' || frame.event === 'error') cursor.terminal = true;
    return { event: frame.event, data: frame.data };
}

async function resume(cursor: Cursor, attempt: number, signal: AbortSignal) {
    await wait(delays[attempt], signal);
    signal.throwIfAborted();
    try {
        const response = await control({ token: cursor.token!, after: cursor.after, action: 'resume' }, signal);
        if (response.ok) return response;
        if ([400, 401, 403, 410].includes(response.status)) throw new TurnDisconnected();
    } catch (error) {
        signal.throwIfAborted();
        if (error instanceof TurnDisconnected) throw error;
    }
    return undefined;
}

async function* readConnection(response: Response, cursor: Cursor, signal: AbortSignal) {
    try {
        for await (const event of readEventStream<SseEventData>(response, {
            signal, defaultEvent: '',
            onInvalidData: event => logger.debug('Invalid stream event', event),
        })) {
            const packet = unpack(cursor, event);
            if (packet) yield packet;
        }
    } catch (error) {
        signal.throwIfAborted();
        if (!cursor.token || cursor.terminal) throw error;
    }
}

/** Never resend a prompt. Only a negotiated direct stream can be reattached.
 * The same dispatcher and content flusher span all connections. */
export async function* turnEvents(initial: Response, signal: AbortSignal) {
    const cursor: Cursor = { after: 0, terminal: false };
    let response: Response | undefined = initial;
    let attempt = 0;
    const stop = () => {
        if (!cursor.token || cursor.terminal) return;
        void control({ token: cursor.token, after: cursor.after, action: 'stop' })
            .catch(() => logger.debug('Stop unavailable, waiting for stream expiry'));
    };
    signal.addEventListener('abort', stop, { once: true });
    try {
        for (;;) {
            if (response) yield* readConnection(response, cursor, signal);
            if (!cursor.token || cursor.terminal) return;
            if (attempt === delays.length) throw new TurnDisconnected();
            response = await resume(cursor, attempt++, signal);
        }
    } finally {
        signal.removeEventListener('abort', stop);
    }
}
