import { act, render } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadReactRuntime } from '@/marketing/reactBlock/loadRuntime';
import { SEALED_FRAME_CSP, SEALED_OUTER_CSP } from '@/marketing/reactBlock/frameDoc';
import { setFrameLogSink } from '@/marketing/reactBlock/frameLog';
import { renderScreen, screenApp } from '@/test/appScreenRender';
import { withQueryClient } from '@/test/queryWrapper';
import type { AppDefinition } from '@/components/admin/Studio/AppStudio/inspector/appDefinition';
import type { RunOpts } from '../../actionRunner/core';
import AppRenderer from '../../AppRenderer';
import { DataProvider } from '../../DataContext';
import { resetFrameFontCache } from './frameFonts';

// The frame's runtime text is its own chunk; loaded first, the block draws on the first render.
beforeAll(async () => { await loadReactRuntime(); }, 60_000);

const ACTION = 'act_pick000001';
const BLOCK = {
    source: 'export default function X() { return null; }',
    compiled: 'module.exports.default = function () { return null; };',
    inputs: { who: { kind: 'static', value: 'Ada' } },
    events: { pick: ACTION },
};
const node = (block: unknown = BLOCK) => ({ id: 'cmp_rb0000001', type: 'react_block', visible: true, style: { span: 12 }, props: { block } });
const ACTIONS = { [ACTION]: { kind: 'toast', message: 'picked' } };

/** The test app with an uploaded font as its body role (design.fonts, schema 3), typed as the stored JSON. */
function withUploadedBodyFont(): AppDefinition {
    return JSON.parse(JSON.stringify({ ...screenApp([node()], ACTIONS), design: { fonts: { body: 'asset:font_1' } } }));
}

const frameOf = (container: HTMLElement) => container.querySelector('iframe') as HTMLIFrameElement;

/** A message as the frame would post it: from its own window, unless `source` says otherwise. */
async function fromFrame(frame: HTMLIFrameElement, data: unknown, source: Window | null = frame.contentWindow) {
    await act(async () => { window.dispatchEvent(new MessageEvent('message', { data, source })); });
}

describe('AppReactBlock', () => {
    it('draws a sealed frame in an outer frame: scripts only, each policy first in its head, and no app data in either document', () => {
        const { container } = renderScreen([node()], {}, ACTIONS);
        const frame = frameOf(container);
        expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
        expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
        const srcdoc = frame.getAttribute('srcdoc') || '';
        expect(srcdoc.startsWith(`<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${SEALED_OUTER_CSP}">`)).toBe(true);
        const inner = new DOMParser().parseFromString(srcdoc, 'text/html').getElementById('bf-inner') as HTMLIFrameElement;
        expect(inner.getAttribute('sandbox')).toBe('allow-scripts');
        const innerDoc = inner.getAttribute('srcdoc') || '';
        expect(innerDoc.startsWith(`<!DOCTYPE html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="${SEALED_FRAME_CSP}">`)).toBe(true);
        expect(srcdoc).not.toContain('Ada');
        expect(innerDoc).toContain('--bf-primary:');
        expect(container.querySelector('.bfa-react_block__root')).not.toBeNull();
    });

    it('hands the frame its resolved inputs by postMessage once it has loaded', async () => {
        const { container } = renderScreen([node()], {}, ACTIONS);
        const frame = frameOf(container);
        const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        await act(async () => { frame.dispatchEvent(new Event('load')); });
        expect(post).toHaveBeenCalledWith({ type: 'bf-react-props', props: { who: 'Ada' } }, '*');
    });

    it('runs the wired action for a declared event from its own frame, and nothing else', async () => {
        const runAction = vi.fn();
        const { container } = renderScreen([node()], { runAction }, ACTIONS);
        const frame = frameOf(container);

        await fromFrame(frame, { type: 'bf-react-event', event: 'pick', value: { id: 7 } });
        expect(runAction).toHaveBeenCalledTimes(1);
        expect(runAction.mock.calls[0][0]).toBe(ACTION);
        expect(runAction.mock.calls[0][1]).toMatchObject({ value: { id: 7 } });

        await fromFrame(frame, { type: 'bf-react-event', event: 'delete', value: 1 });
        await fromFrame(frame, { type: 'bf-react-event', event: 'pick', value: 'x'.repeat(20_000) });
        await fromFrame(frame, { type: 'bf-react-event', event: 'pick', value: 1 }, window);
        await fromFrame(frame, { type: 'bf-react-event', event: 'pick', value: 1 }, null);
        expect(runAction).toHaveBeenCalledTimes(1);
    });

    it('hands its frame\'s console lines to the sink with its node id, only when a sink is set (the headless render)', async () => {
        const lines: unknown[] = [];
        setFrameLogSink((entry) => { lines.push(entry); });
        try {
            const { container } = renderScreen([node()], {}, ACTIONS);
            await fromFrame(frameOf(container), { type: 'bf-react-log', level: 'error', text: 'boom' });
            expect(lines).toEqual([{ nodeId: 'cmp_rb0000001', level: 'error', text: 'boom' }]);
        } finally {
            setFrameLogSink(null);
        }
        const { container } = renderScreen([node()], {}, ACTIONS);
        expect(frameOf(container).getAttribute('srcdoc')).not.toContain('&quot;log&quot;');
    });

    it('runs nothing in the editor, and says what is missing there', async () => {
        const runAction = vi.fn();
        const { container } = renderScreen([node()], { runAction, mode: 'edit' }, ACTIONS);
        await fromFrame(frameOf(container), { type: 'bf-react-event', event: 'pick', value: 1 });
        expect(runAction).not.toHaveBeenCalled();

        const pending = renderScreen([node({ source: 'export default 1', compileError: 'component.tsx:1:1: broken\nmore' })], { mode: 'edit' }, ACTIONS);
        expect(pending.container.querySelector('iframe')).toBeNull();
        expect(pending.container.querySelector('[data-app-react-block="not-compiled"]')?.textContent).toContain('component.tsx:1:1: broken');

        const empty = renderScreen([node({})], { mode: 'edit' }, ACTIONS);
        expect(empty.container.querySelector('[data-app-react-block="empty"]')).not.toBeNull();
    });

    it('draws nothing for a viewer when the block does not compile', () => {
        const { container } = renderScreen([node({ source: 'x' })], {}, ACTIONS);
        expect(container.querySelector('iframe')).toBeNull();
        expect(container.querySelector('[data-app-react-block]')).toBeNull();
    });

    it('answers an event with an id: true only when the wired action ran to the end, one boolean and nothing else', async () => {
        const verdicts = [true, false];
        const runAction = vi.fn(async (_id: string, opts?: RunOpts) => { opts?.onSettled?.(verdicts.shift() as boolean); });
        const { container } = renderScreen([node()], { runAction }, ACTIONS);
        const frame = frameOf(container);
        const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        const answers = () => post.mock.calls.filter(([m]) => (m as { type?: string }).type === 'bf-react-result');

        await fromFrame(frame, { type: 'bf-react-event', event: 'pick', value: { id: 7 }, id: 1 });
        await fromFrame(frame, { type: 'bf-react-event', event: 'pick', value: { id: 8 }, id: 2 });
        await fromFrame(frame, { type: 'bf-react-event', event: 'delete', value: 1, id: 3 });
        await fromFrame(frame, { type: 'bf-react-event', event: 'pick', value: 'x'.repeat(20_000), id: 4 });
        expect(runAction).toHaveBeenCalledTimes(2);
        expect(answers()).toEqual([
            [{ type: 'bf-react-result', id: 1, ok: true }, '*'],
            [{ type: 'bf-react-result', id: 2, ok: false }, '*'],
            [{ type: 'bf-react-result', id: 3, ok: false }, '*'],
            [{ type: 'bf-react-result', id: 4, ok: false }, '*'],
        ]);
    });

    it('answers false in the editor, and past the rate cap, without running anything more', async () => {
        const runAction = vi.fn(async (_id: string, opts?: RunOpts) => { opts?.onSettled?.(true); });
        const edit = renderScreen([node()], { runAction, mode: 'edit' }, ACTIONS);
        const editFrame = frameOf(edit.container);
        const editPost = vi.spyOn(editFrame.contentWindow as Window, 'postMessage');
        await fromFrame(editFrame, { type: 'bf-react-event', event: 'pick', value: 1, id: 1 });
        expect(runAction).not.toHaveBeenCalled();
        expect(editPost).toHaveBeenCalledWith({ type: 'bf-react-result', id: 1, ok: false }, '*');
        edit.unmount();

        const { container } = renderScreen([node()], { runAction }, ACTIONS);
        const frame = frameOf(container);
        const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        for (let id = 1; id <= 11; id += 1) await fromFrame(frame, { type: 'bf-react-event', event: 'pick', value: id, id });
        expect(runAction).toHaveBeenCalledTimes(10);
        expect(post).toHaveBeenCalledWith({ type: 'bf-react-result', id: 11, ok: false }, '*');
    });

    it('hands the frame the app\'s soft primary, status colours, elevation, spacing and heading font as --bf-*', () => {
        const { container } = renderScreen([node()], {}, ACTIONS);
        const innerDoc = new DOMParser().parseFromString(frameOf(container).getAttribute('srcdoc') || '', 'text/html').getElementById('bf-inner')?.getAttribute('srcdoc') || '';
        for (const name of ['--bf-primary-soft:', '--bf-success:', '--bf-warning:', '--bf-danger:', '--bf-shadow:', '--bf-shadow-lg:', '--bf-space:', '--bf-font-heading:']) expect(innerDoc).toContain(name);
        expect(innerDoc).toContain(':where(.bf-btn)');
    });

    it('keeps the fallback font where there is no query provider (the headless screenshot mount): nothing is fetched', async () => {
        resetFrameFontCache();
        const fetchSpy = vi.spyOn(window, 'fetch');
        try {
            const definition = withUploadedBodyFont();
            const { container } = render(<DataProvider appId="app_1"><AppRenderer definition={definition} screenId="scr_case" mode="run" /></DataProvider>);
            await act(async () => { await new Promise((r) => { setTimeout(r, 20); }); });
            expect(fetchSpy).not.toHaveBeenCalled();
            expect(frameOf(container).getAttribute('srcdoc')).not.toContain('@font-face{font-family:');
        } finally {
            fetchSpy.mockRestore();
        }
    });

    it('sends an uploaded font as a data rule without replacing the running frame', async () => {
        resetFrameFontCache();
        const bytes = new Uint8Array(32);
        bytes.set([0x77, 0x4f, 0x46, 0x32]);
        const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async () => new Response(bytes.buffer, { status: 200 }));
        try {
            const definition = withUploadedBodyFont();
            const { container } = render(withQueryClient(<DataProvider appId="app_1"><AppRenderer definition={definition} screenId="scr_case" mode="run" /></DataProvider>));
            const frame = frameOf(container);
            const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
            await vi.waitFor(() => expect(post).toHaveBeenCalledWith({
                type: 'bf-react-fonts',
                css: expect.stringContaining('@font-face{font-family:"app-font-font_1";src:url(data:font/woff2;base64,d09GMg'),
            }, '*'));
            expect(frameOf(container)).toBe(frame);
            expect(String(fetchSpy.mock.calls[0][0])).toContain('/api/studio-apps/app_1/assets/font_1');
            const inner = new DOMParser().parseFromString(frame.getAttribute('srcdoc') || '', 'text/html').getElementById('bf-inner')?.getAttribute('srcdoc') || '';
            expect(inner).not.toContain('data:font/woff2;base64,d09GMg');
            expect(inner.startsWith(`<!DOCTYPE html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="${SEALED_FRAME_CSP}">`)).toBe(true);
        } finally {
            fetchSpy.mockRestore();
        }
    });
});
