import { createPortal } from 'react-dom';
import { PortalRoot } from '@/components/shared/portalRoot';
import { act, render } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ReactFrame, { FRAME_SANDBOX, MAX_FRAME_HEIGHT, type ReactFrameProps } from './ReactFrame';

const BASE: ReactFrameProps = {
    runtime: 'window.__bfReactMount = function () {};',
    compiled: 'module.exports.default = function () { return null; };',
    css: '',
    theme: ':root{--bf-primary:#F5A623;}',
    props: { title: 'Hello' },
    mode: 'public',
    minHeight: 240,
    title: 'React component',
};

function setup(over: Partial<ReactFrameProps> = {}) {
    const utils = render(<ReactFrame {...BASE} {...over} />);
    const frame = utils.container.querySelector('iframe') as HTMLIFrameElement;
    return { ...utils, frame };
}

function post(data: unknown, source: MessageEventSource | null) {
    act(() => {
        window.dispatchEvent(new MessageEvent('message', { data, source }));
    });
}

/** The answers posted into a frame (its load also posts the props). */
function answersOf(spy: { mock: { calls: unknown[][] } }) {
    return spy.mock.calls.filter(([m]) => (m as { type?: string }).type === 'bf-react-result');
}

describe('ReactFrame', () => {
    it('holds both kinds of data and calls while the next editor build is loading', () => {
        const options = { ...BASE, policy: 'sealed' as const, refresh: { retry: 0 }, onFrameCall: vi.fn() };
        const { frame, rerender } = setup(options);
        const sent = vi.spyOn(frame.contentWindow!, 'postMessage');
        const next = { ...options, props: { title: 'After' }, frameState: { vars: { status: 2 }, strings: {} } };
        rerender(<ReactFrame {...next} refresh={{ retry: 0, loading: true }} />);
        act(() => { frame.dispatchEvent(new Event('load')); });
        post({ type: 'bf-call', id: 1 }, frame.contentWindow);
        expect(options.onFrameCall).not.toHaveBeenCalled();
        expect(sent).not.toHaveBeenCalled();
        rerender(<ReactFrame {...next} />);
        expect(sent.mock.calls.map(([message]) => message)).toEqual([
            { type: 'bf-state', ...next.frameState },
            { type: 'bf-react-props', props: next.props },
        ]);
    });

    it('replays the latest settings and variables after applying a deferred update, without replacing the frame', () => {
        const options = { ...BASE, policy: 'sealed' as const, frameState: { vars: { status: 1 }, strings: {} } };
        const { frame, rerender, container } = setup({ ...options, refresh: { retry: 0 } });
        const sent = vi.spyOn(frame.contentWindow!, 'postMessage');
        const report = (attempt: number, state: string) => post({ type: 'bf-react-event', event: 'studio.refresh', value: { attempt, state } }, frame.contentWindow);
        const compiled = BASE.compiled + '\n/* second */';
        const next = { ...options, compiled, props: { title: 'Changed' }, frameState: { vars: { status: 2 }, strings: {} } };
        rerender(<ReactFrame {...next} refresh={{ retry: 0 }} />);
        expect(sent.mock.calls.map(([message]) => message)).toEqual([{ type: 'bf-project-update', compiled, force: false, attempt: 1 }]);
        sent.mockClear();
        report(1, 'pending');
        report(1, 'applied');
        const latest = { ...next, props: { title: 'Latest' } };
        rerender(<ReactFrame {...latest} refresh={{ retry: 0 }} />);
        expect(sent).not.toHaveBeenCalled();
        rerender(<ReactFrame {...latest} refresh={{ retry: 1 }} />);
        report(1, 'applied');
        expect(sent.mock.calls.map(([message]) => message)).toEqual([{ type: 'bf-project-update', compiled, force: true, attempt: 2 }]);
        sent.mockClear();
        report(2, 'applied');
        expect(container.querySelector('iframe')).toBe(frame);
        expect(sent.mock.calls.map(([message]) => message)).toEqual([
            { type: 'bf-state', ...latest.frameState },
            { type: 'bf-react-props', props: latest.props },
        ]);
    });

    it('is sandboxed without same-origin, marked for screenshots, lazy, titled and starts at minHeight', () => {
        const { frame } = setup();
        expect(frame.getAttribute('sandbox')).toBe(FRAME_SANDBOX);
        expect(FRAME_SANDBOX).not.toContain('allow-same-origin');
        expect(frame.getAttribute('data-cms-frame')).toBe('react');
        expect(frame.getAttribute('loading')).toBe('lazy');
        expect(frame.getAttribute('title')).toBe('React component');
        expect(frame.getAttribute('height')).toBe('240');
        expect(frame.getAttribute('srcdoc')).toContain('"title":"Hello"');
    });

    it('takes the height its own frame reports, and ignores every other window', () => {
        const { frame } = setup();
        post({ type: 'bf-react-resize', height: 512.2 }, frame.contentWindow);
        expect(frame.getAttribute('height')).toBe('513');

        post({ type: 'bf-react-resize', height: 9 }, window);
        post({ type: 'bf-react-resize', height: 9 }, null);
        expect(frame.getAttribute('height')).toBe('513');

        post({ type: 'bf-react-resize', height: 10 ** 9 }, frame.contentWindow);
        expect(frame.getAttribute('height')).toBe(String(MAX_FRAME_HEIGHT));
        post({ type: 'bf-react-resize', height: 'x' }, frame.contentWindow);
        expect(frame.getAttribute('height')).toBe(String(MAX_FRAME_HEIGHT));
        post({ type: 'bf-react-resize', height: 0 }, frame.contentWindow);
        expect(frame.getAttribute('height')).toBe('0');
    });

    it('keeps two frames apart: each listens to its own window only', () => {
        const utils = render(<><ReactFrame {...BASE} /><ReactFrame {...BASE} /></>);
        const [a, b] = Array.from(utils.container.querySelectorAll('iframe'));
        post({ type: 'bf-react-resize', height: 300 }, b.contentWindow);
        expect(a.getAttribute('height')).toBe('240');
        expect(b.getAttribute('height')).toBe('300');
    });

    it('posts new props into the running frame and leaves the document alone', () => {
        const { frame, rerender } = setup();
        const before = frame.getAttribute('srcdoc');
        const win = frame.contentWindow as Window;
        const spy = vi.spyOn(win, 'postMessage');
        rerender(<ReactFrame {...BASE} props={{ title: 'Changed' }} />);
        expect(frame.getAttribute('srcdoc')).toBe(before);
        expect(spy).toHaveBeenCalledWith({ type: 'bf-react-props', props: { title: 'Changed' } }, '*');

        spy.mockClear();
        rerender(<ReactFrame {...BASE} props={{ title: 'Changed' }} />);
        expect(spy).not.toHaveBeenCalled(); // same values, new object: nothing to send
    });

    it('rebuilds the document when the code, the css or the theme change, with the props of that moment', () => {
        const { frame, rerender, container } = setup();
        const current = () => container.querySelector('iframe') as HTMLIFrameElement;
        rerender(<ReactFrame {...BASE} props={{ title: 'Later' }} />);
        expect(current()).toBe(frame);
        const first = frame.getAttribute('srcdoc');
        expect(first).toContain('"title":"Hello"');

        rerender(<ReactFrame {...BASE} props={{ title: 'Later' }} compiled="module.exports.default = function () { return 1; };" />);
        expect(current().getAttribute('srcdoc')).not.toBe(first);
        expect(current().getAttribute('srcdoc')).toContain('"title":"Later"');

        // The website's block keeps its element: a new theme never shows an empty frame meanwhile.
        const second = current();
        rerender(<ReactFrame {...BASE} props={{ title: 'Later' }} compiled="module.exports.default = function () { return 1; };" theme=":root{--bf-primary:#000;}" />);
        expect(current()).toBe(second);
        expect(current().getAttribute('srcdoc')).toContain('--bf-primary:#000;');
    });

    it('sealed: a new document never goes into the element that holds (or still loads) the old one', () => {
        // A browser can keep the first document of a frame whose srcdoc changed before it loaded.
        const { rerender, container } = setup({ policy: 'sealed' });
        const first = container.querySelector('iframe') as HTMLIFrameElement;
        rerender(<ReactFrame {...BASE} policy="sealed" theme=":root{--bf-primary:#000;}" />);
        const second = container.querySelector('iframe') as HTMLIFrameElement;
        expect(second).not.toBe(first);
        expect(first.isConnected).toBe(false);
        expect(second.getAttribute('srcdoc')).toContain('--bf-primary:#000;');
    });

    it('sealed: late font faces arrive in the same frame and get replayed on its next load', () => {
        const { frame, rerender, container } = setup({ policy: 'sealed' });
        const doc = frame.srcdoc;
        const spy = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        const css = '@font-face{font-family:"Head";src:url(data:font/woff2;base64,d09GMg==)}';
        const type = 'bf-react-fonts';
        rerender(<ReactFrame {...BASE} policy="sealed" fontCss={css} />);
        expect(container.querySelector('iframe')).toBe(frame);
        expect(frame.srcdoc).toBe(doc);
        expect(spy).toHaveBeenCalledWith({ type, css }, '*');
        spy.mockClear();
        act(() => { frame.dispatchEvent(new Event('load')); });
        expect(spy).toHaveBeenCalledWith({ type, css }, '*');
        rerender(<ReactFrame {...BASE} policy="sealed" fontCss="" />);
        expect(spy).toHaveBeenCalledWith({ type, css: '' }, '*');
        expect(container.querySelector('iframe')).toBe(frame);
    });

    it('delivers an outstanding action result even when a font loads before the reply', async () => {
        let finish: (ok: boolean) => void = () => undefined;
        const onFrameEvent = () => new Promise<boolean>((resolve) => { finish = resolve; });
        const { frame, rerender } = setup({ policy: 'sealed', onFrameEvent });
        const spy = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        post({ type: 'bf-react-event', event: 'save', id: 8 }, frame.contentWindow);
        rerender(<ReactFrame {...BASE} policy="sealed" onFrameEvent={onFrameEvent} fontCss="@font-face{}" />);
        await act(async () => { finish(true); });
        expect(answersOf(spy)).toEqual([[{ type: 'bf-react-result', id: 8, ok: true }, '*']]);
    });

    it('never sends app fonts to a site block', () => {
        const { frame, rerender } = setup();
        const spy = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        rerender(<ReactFrame {...BASE} fontCss="@font-face{}" />);
        act(() => { frame.dispatchEvent(new Event('load')); });
        expect(spy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'bf-react-fonts' }), '*');
    });

    it('sealed: answers an event that carries an id with one boolean, to its own frame only', async () => {
        const answers: Array<() => Promise<boolean>> = [async () => true, async () => false, async () => { throw new Error('x'); }];
        const onFrameEvent = vi.fn(() => (answers.shift() as () => Promise<boolean>)());
        const { frame } = setup({ policy: 'sealed', onFrameEvent });
        const spy = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        const fromFrame = async (data: unknown, source: MessageEventSource | null = frame.contentWindow) => {
            await act(async () => { window.dispatchEvent(new MessageEvent('message', { data, source })); });
        };
        await fromFrame({ type: 'bf-react-event', event: 'save', value: 1, id: 1 });
        await fromFrame({ type: 'bf-react-event', event: 'save', value: 1, id: 2 });
        await fromFrame({ type: 'bf-react-event', event: 'save', value: 1, id: 3 });
        expect(answersOf(spy)).toEqual([
            [{ type: 'bf-react-result', id: 1, ok: true }, '*'],
            [{ type: 'bf-react-result', id: 2, ok: false }, '*'],
            [{ type: 'bf-react-result', id: 3, ok: false }, '*'],
        ]);

        spy.mockClear();
        onFrameEvent.mockImplementation(() => Promise.resolve(true));
        await fromFrame({ type: 'bf-react-event', event: 'save', value: 1 }); // no id: nobody waits
        await fromFrame({ type: 'bf-react-event', event: 'save', value: 1, id: -4 });
        await fromFrame({ type: 'bf-react-event', event: 'save', value: 1, id: 5 }, window);
        expect(answersOf(spy)).toEqual([]);
        expect(onFrameEvent).toHaveBeenCalledTimes(5);
    });

    it('sealed: an answer for a document that was rebuilt or taken down is dropped', async () => {
        let release: (ok: boolean) => void = () => undefined;
        const onFrameEvent = vi.fn(() => new Promise<boolean>((resolve) => { release = resolve; }));
        const { frame, rerender, unmount } = setup({ policy: 'sealed', onFrameEvent });
        const spy = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        await act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'bf-react-event', event: 'save', id: 1 }, source: frame.contentWindow })); });
        rerender(<ReactFrame {...BASE} policy="sealed" onFrameEvent={onFrameEvent} compiled="module.exports.default = function () { return 2; };" />);
        await act(async () => { release(true); });
        expect(answersOf(spy)).toEqual([]);

        await act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'bf-react-event', event: 'save', id: 1 }, source: frame.contentWindow })); });
        unmount();
        await act(async () => { release(true); });
        expect(answersOf(spy)).toEqual([]);
    });

    it('a website frame hands no event to anyone and answers none', async () => {
        const onFrameEvent = vi.fn(() => Promise.resolve(true));
        const { frame } = setup({ onFrameEvent });
        const spy = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        await act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'bf-react-event', event: 'save', id: 1 }, source: frame.contentWindow })); });
        expect(onFrameEvent).not.toHaveBeenCalled();
        expect(answersOf(spy)).toEqual([]);
    });

    it('sealed with onFrameLog: builds the frame listening and hands its console lines on; without it the frame keeps them', () => {
        const onFrameLog = vi.fn();
        const { frame } = setup({ policy: 'sealed', onFrameLog });
        expect(frame.getAttribute('srcdoc')).toContain('&quot;log&quot;:true');
        post({ type: 'bf-react-log', level: 'warn', text: 'careful' }, frame.contentWindow);
        post({ type: 'bf-react-log', level: 'error', text: 'not mine' }, window);
        post({ type: 'bf-react-log', level: 'error', text: 42 }, frame.contentWindow);
        expect(onFrameLog.mock.calls).toEqual([[{ level: 'warn', text: 'careful' }]]);

        const quiet = setup({ policy: 'sealed' });
        expect(quiet.frame.getAttribute('srcdoc')).not.toContain('&quot;log&quot;');
    });

    it('sealed: hands a failed draw (with its message) and a drawn one of its own frame on; nothing else is a failed draw', () => {
        const onFrameDraw = vi.fn();
        const { frame } = setup({ policy: 'sealed', onFrameDraw });
        post({ type: 'bf-react-render-failed', message: 'broken while drawing' }, frame.contentWindow);
        post({ type: 'bf-react-error', message: 'a rejected promise' }, frame.contentWindow);
        post({ type: 'bf-react-render-failed', message: 'not mine' }, window);
        post({ type: 'bf-react-render-failed', message: 42 }, frame.contentWindow);
        post({ type: 'bf-react-drawn' }, frame.contentWindow);
        expect(onFrameDraw.mock.calls).toEqual([[{ ok: false, message: 'broken while drawing' }], [{ ok: true }]]);
    });

    it('holds its space without a document while the runtime loads', () => {
        const { frame } = setup({ runtime: null });
        expect(frame.hasAttribute('srcdoc')).toBe(false);
        expect(frame.getAttribute('height')).toBe('240');
    });
});

it('sends the sealed relay to the editor only inside a dedicated device portal', () => {
    const device = document.createElement('iframe');
    device.setAttribute('data-studio-device', '');
    document.body.appendChild(device);
    const host = device.contentDocument!.body;
    const frame = <ReactFrame {...BASE} policy="sealed" />;
    const view = render(frame);
    try {
        expect(view.container.querySelector('iframe')?.srcdoc).not.toContain('window.parent.parent');
        view.rerender(createPortal(<PortalRoot.Provider value={host}>{frame}</PortalRoot.Provider>, host));
        expect(host.querySelector('iframe')?.srcdoc).toContain('window.parent.parent');
        device.removeAttribute('data-studio-device');
        view.rerender(createPortal(<PortalRoot.Provider value={host}><ReactFrame {...BASE} policy="sealed" /></PortalRoot.Provider>, host));
        expect(host.querySelector('iframe')?.srcdoc).not.toContain('window.parent.parent');
        view.rerender(<PortalRoot.Provider value={document.body}>{frame}</PortalRoot.Provider>);
        expect(view.container.querySelector('iframe')?.srcdoc).not.toContain('window.parent.parent');
    } finally {
        view.unmount();
        device.remove();
    }
});
