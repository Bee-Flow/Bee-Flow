import { describe, expect, it, vi } from 'vitest';
import { installRelay } from './sealedRelay';

type Listener = (e: { source: unknown; data: unknown }) => void;

function setup(inDevice = false) {
    let listener: Listener = () => undefined;
    const parent = { postMessage: vi.fn() };
    const inner = { postMessage: vi.fn() };
    const device = { postMessage: vi.fn() };
    const win = { parent: inDevice ? device : parent, addEventListener: (_type: 'message', fn: Listener) => { listener = fn; } };
    installRelay(win, { contentWindow: inner }, inDevice ? parent : undefined);
    return { parent, inner, device, send: (source: unknown, data: unknown) => listener({ source, data }) };
}

describe('installRelay (the outer frame of a sealed block)', () => {
    it('accepts only the designated owner and returns messages only there in a device preview', () => {
        const { parent, device, inner, send } = setup(true);
        const props = { type: 'bf-react-props', props: { title: 'Preview' } };
        const notice = { type: 'bf-react-resize', height: 245 };
        send(device, props);
        send({}, props);
        send(inner, props);
        expect(inner.postMessage).not.toHaveBeenCalled();
        send(parent, props);
        expect(inner.postMessage).toHaveBeenCalledWith(props, '*');
        send(device, notice);
        expect(parent.postMessage).not.toHaveBeenCalled();
        send(inner, notice);
        expect(parent.postMessage).toHaveBeenCalledWith(notice, '*');
        expect(device.postMessage).not.toHaveBeenCalled();
    });

    it('only carries the host’s safe update attempt number into the editor', () => {
        const { parent, inner, send } = setup();
        const update = { type: 'bf-project-update', compiled: 'void 0;', force: false };
        send(parent, { ...update, attempt: 4, extra: true });
        expect(inner.postMessage).toHaveBeenLastCalledWith({ ...update, attempt: 4 }, '*');
        send(parent, { ...update, attempt: '4' });
        expect(inner.postMessage).toHaveBeenLastCalledWith(update, '*');
    });

    it('passes props from the app page to the inner frame, rebuilt', () => {
        const { parent, inner, send } = setup();
        send(parent, { type: 'bf-react-props', props: { who: 'Ada' }, extra: 'dropped' });
        expect(inner.postMessage).toHaveBeenCalledWith({ type: 'bf-react-props', props: { who: 'Ada' } }, '*');
    });

    it('accepts a bounded font update from the host only and forwards no other fields', () => {
        const { parent, inner, send } = setup();
        const css = '@font-face{font-family:"Head";src:url(data:font/woff2;base64,d09GMg==)}';
        const type = 'bf-react-fonts';
        send(inner, { type, css });
        send({}, { type, css });
        for (const bad of [false, null, {}, 'html{color:teal}', css.repeat(6000)]) send(parent, { type, css: bad });
        expect(inner.postMessage).not.toHaveBeenCalled();
        expect(parent.postMessage).not.toHaveBeenCalled();
        send(parent, { type, css, other: 42 });
        send(parent, { type, css: '' });
        expect(inner.postMessage.mock.calls).toEqual([[{ type, css }, '*'], [{ type, css: '' }, '*']]);
    });

    it('passes a height and an event from the inner frame to the app page, rebuilt and capped', () => {
        const { parent, inner, send } = setup();
        send(inner, { type: 'bf-react-resize', height: 99999.2, extra: 1 });
        send(inner, { type: 'bf-react-event', event: 'pick', value: { id: 3 }, extra: 1 });
        expect(parent.postMessage.mock.calls).toEqual([
            [{ type: 'bf-react-resize', height: 20000 }, '*'],
            [{ type: 'bf-react-event', event: 'pick', value: { id: 3 } }, '*'],
        ]);
    });

    it('passes an event\'s id outward only as a safe non-negative integer, and an event without one as before', () => {
        const { parent, inner, send } = setup();
        send(inner, { type: 'bf-react-event', event: 'save', value: 1, id: 7 });
        send(inner, { type: 'bf-react-event', event: 'save', value: 1 });
        for (const id of [-1, 1.5, '7', Number.MAX_SAFE_INTEGER + 2, NaN, null, { valueOf: () => 1 }]) send(inner, { type: 'bf-react-event', event: 'save', value: 1, id });
        expect(parent.postMessage.mock.calls).toEqual([
            [{ type: 'bf-react-event', event: 'save', value: 1, id: 7 }, '*'],
            [{ type: 'bf-react-event', event: 'save', value: 1 }, '*'],
        ]);
    });

    it('passes an answer inward rebuilt as { type, id, ok } with ok a boolean, and nothing else', () => {
        const { parent, inner, send } = setup();
        send(parent, { type: 'bf-react-result', id: 3, ok: true, result: { rows: ['secret'] }, props: { x: 1 } });
        send(parent, { type: 'bf-react-result', id: 4, ok: 'yes' });
        send(parent, { type: 'bf-react-result', id: -1, ok: true });
        send(parent, { type: 'bf-react-result', id: '5', ok: true });
        send(inner, { type: 'bf-react-result', id: 6, ok: true }); // the frame cannot answer itself through the relay
        send({}, { type: 'bf-react-result', id: 7, ok: true });
        expect(inner.postMessage.mock.calls).toEqual([
            [{ type: 'bf-react-result', id: 3, ok: true }, '*'],
            [{ type: 'bf-react-result', id: 4, ok: false }, '*'],
        ]);
        expect(parent.postMessage).not.toHaveBeenCalled();
    });

    it('passes a console line from the inner frame outward rebuilt, cut to 500 characters and at most 50, never inward', () => {
        const { parent, inner, send } = setup();
        send(inner, { type: 'bf-react-log', level: 'warn', text: 'careful', extra: 1 });
        send(inner, { type: 'bf-react-log', level: 'debug', text: 'x'.repeat(900) });
        send(inner, { type: 'bf-react-log', level: 'error', text: { not: 'text' } });
        send(parent, { type: 'bf-react-log', level: 'error', text: 'from the page' });
        for (let i = 0; i < 60; i += 1) send(inner, { type: 'bf-react-log', level: 'error', text: `line ${i}` });
        const calls = parent.postMessage.mock.calls.map((c) => c[0]);
        expect(calls[0]).toEqual({ type: 'bf-react-log', level: 'warn', text: 'careful' });
        expect(calls[1]).toEqual({ type: 'bf-react-log', level: 'error', text: 'x'.repeat(500) });
        expect(calls).toHaveLength(50);
        expect(inner.postMessage).not.toHaveBeenCalled();
    });

    it('passes a failed draw outward as its message only, cut to 500 characters, at most 50; a drawn one as itself', () => {
        const { parent, inner, send } = setup();
        send(inner, { type: 'bf-react-render-failed', message: 'x'.repeat(700), stack: 'at Secret (about:srcdoc:1:1)' });
        send(inner, { type: 'bf-react-render-failed', message: { not: 'text' } });
        send(parent, { type: 'bf-react-render-failed', message: 'from the page' });
        send(inner, { type: 'bf-react-drawn', extra: 1 });
        expect(parent.postMessage.mock.calls).toEqual([
            [{ type: 'bf-react-render-failed', message: 'x'.repeat(500) }, '*'],
            [{ type: 'bf-react-drawn' }, '*'],
        ]);
        for (let i = 0; i < 60; i += 1) send(inner, { type: 'bf-react-render-failed', message: `again ${i}` });
        expect(parent.postMessage.mock.calls.filter(([m]) => (m as { type: string }).type === 'bf-react-render-failed')).toHaveLength(50);
        expect(inner.postMessage).not.toHaveBeenCalled();
    });

    it('drops every other type, and any message from the wrong side', () => {
        const { parent, inner, send } = setup();
        send(inner, { type: 'bf-react-props', props: {} });
        send(inner, { type: 'bf-react-error', message: 'x' });
        send(inner, { type: 'bf-react-resize', height: -1 });
        send(inner, { type: 'bf-react-event', event: '' });
        send(inner, { type: 'bf-react-event', event: 'x'.repeat(41) });
        send(parent, { type: 'bf-react-event', event: 'pick' });
        send(parent, { type: 'bf-react-resize', height: 10 });
        send({}, { type: 'bf-react-props', props: {} });
        send({}, { type: 'bf-react-event', event: 'pick' });
        send(inner, 'bf-react-event');
        expect(parent.postMessage).not.toHaveBeenCalled();
        expect(inner.postMessage).not.toHaveBeenCalled();
    });

    it('is self-contained: its source text runs on its own (it is written into the outer document)', () => {
        const relay = new Function(`return (${String(installRelay)});`)() as typeof installRelay;
        let listener: Listener = () => undefined;
        const parent = { postMessage: vi.fn() };
        const inner = { postMessage: vi.fn() };
        relay({ parent, addEventListener: (_t, fn) => { listener = fn; } }, { contentWindow: inner });
        listener({ source: inner, data: { type: 'bf-react-resize', height: 5 } });
        expect(parent.postMessage).toHaveBeenCalledWith({ type: 'bf-react-resize', height: 5 }, '*');
    });
});
