import { apiFetch } from './typedRequest';

type Control = { token: string; after: number; action: 'stop' | 'resume' };

export function control(streamControl: Control, signal?: AbortSignal) {
    return apiFetch('POST /ai/chat/direct/control', {
        body: streamControl,
        init: signal ? { signal } : { keepalive: true },
    });
}
