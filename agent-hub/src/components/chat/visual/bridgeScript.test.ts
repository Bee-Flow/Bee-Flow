/**
 * The show_visual bridge (./bridgeScript.ts) against the chat's own check of its messages (./frameMessages.ts): what
 * the bridge builds from a form is a message the chat accepts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bridgeScript } from './bridgeScript';
import { parseBridgeMessage } from './frameMessages';

type Handler = (e: unknown) => void;

/** Run the bridge in this document; its listeners are caught so a test can hand them a trusted event. */
function runBridge(channel: string) {
    const handlers: Record<string, Handler> = {};
    const add = vi.spyOn(document, 'addEventListener').mockImplementation((type: string, h: unknown) => { handlers[type] = h as Handler; });
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    try {
        new Function(bridgeScript(channel, '*'))();
    } finally {
        add.mockRestore();
    }
    return { handlers, post };
}

afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
});

describe('the show_visual bridge', () => {
    it('a form whose context and fields together pass the key limit still sends a message the chat accepts', () => {
        const context = Object.fromEntries(Array.from({ length: 36 }, (_, i) => [`k${i}`, i]));
        const fields = Array.from({ length: 10 }, (_, i) => `<input name="f${i}" value="v${i}">`).join('');
        document.body.innerHTML = `<form data-bf-action="send_form" data-bf-context='${JSON.stringify(context)}'>${fields}<button type="submit">Go</button></form>`;
        const { handlers, post } = runBridge('ch-1');
        const button = document.querySelector('button') as HTMLButtonElement;
        handlers.click({ isTrusted: true, target: button, preventDefault: () => undefined });
        const actions = post.mock.calls.map(([m]) => m as Record<string, unknown>).filter((m) => m.type === 'action');
        expect(actions).toHaveLength(1);
        const parsed = parseBridgeMessage(actions[0], 'ch-1');
        expect(parsed).toMatchObject({ type: 'action', name: 'send_form' });
        expect(Object.keys((parsed as { context: Record<string, unknown> }).context)).toHaveLength(40);
    });
});
