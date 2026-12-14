// @vitest-environment node
/**
 * The real thing, end to end: the runtime bundle vite.cmsReactRuntime.mjs
 * builds (React 19, production), a component compiled by the shared compiler
 * on esbuild-wasm, and the frame document buildReactFrameDoc writes, run in a
 * jsdom window that executes the document's scripts the way the sandboxed
 * frame does. Proves the require shim, the mount, the props message, the
 * height report and the error path.
 */
import * as esbuild from 'esbuild-wasm';
import { describe, it, expect } from 'vitest';
import runtime from 'virtual:cms-react-runtime';
import { compileReactBlock } from '@shared/cmsReact/compile.mjs';
import type { FrameMode, FramePolicy } from '../frameDoc';
import { runFrame, until, type Posted } from './frameTestkit';

async function compile(source: string): Promise<string> {
    const result = await compileReactBlock(esbuild, source);
    if (!result.ok) throw new Error(result.error);
    return result.code;
}

/** Load a frame document with the website runtime; see frameTestkit. */
function loadFrame(compiled: string, props: Record<string, unknown>, mode: FrameMode = 'public', policy: FramePolicy = 'site', log = false) {
    return runFrame({ runtime, compiled, props, mode, policy, log });
}

const COUNTER = `
import { useState } from 'react';
export default function Counter({ label }: { label: string }) {
  const [n, setN] = useState(0);
  return <button type="button" onClick={() => setN(n + 1)}>{label}: {n}</button>;
}`;

describe('cms react runtime (built bundle in jsdom)', () => {
    it('is a self-contained IIFE: no CDN, no import, no development build', () => {
        expect(runtime.startsWith('(function')).toBe(true);
        expect(runtime).not.toMatch(/esm\.sh|unpkg|jsdelivr/);
        expect(runtime).not.toMatch(/<\/script/i);
        expect(runtime).not.toContain('process.env');
    });

    it('mounts a compiled component, keeps its state across new props, and reports its height', async () => {
        const { dom, posted } = loadFrame(await compile(COUNTER), { label: 'Clicks' });
        const doc = dom.window.document;
        await until(() => doc.querySelector('button') !== null);
        const button = doc.querySelector('button') as HTMLButtonElement;
        expect(button.textContent).toBe('Clicks: 0');

        button.click();
        await until(() => button.textContent === 'Clicks: 1');

        dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
            data: { type: 'bf-react-props', props: { label: 'Taps' } },
            source: dom.window,
        }));
        await until(() => doc.querySelector('button')?.textContent === 'Taps: 1');

        await until(() => posted.some((m) => m.type === 'bf-react-resize'));
        const resize = posted.find((m) => m.type === 'bf-react-resize');
        expect(typeof resize?.height).toBe('number');
        dom.window.close();
    });

    it('keeps focus and local state while the host installs or removes font faces in a sealed document', async () => {
        const { dom } = loadFrame(await compile(COUNTER), {}, 'public', 'sealed');
        const doc = dom.window.document;
        const send = (data: unknown, fromParent = true) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
            data, source: fromParent ? dom.window : null,
        }));
        send({ type: 'bf-react-props', props: { label: 'Clicks' } });
        await until(() => doc.querySelector('button') !== null);
        const button = doc.querySelector('button') as HTMLButtonElement;
        button.focus();
        button.click();
        await until(() => button.textContent === 'Clicks: 1');
        const css = '@font-face{font-family:"Frame";src:url(data:font/woff2;base64,d09GMg==)}';
        const type = 'bf-react-fonts';
        const present = () => Array.from(doc.head.querySelectorAll('style')).filter(el => el.textContent === css);
        send({ type, css }, false);
        expect(present()).toHaveLength(0);
        send({ type, css });
        send({ type, css });
        expect(present()).toHaveLength(1);
        expect(doc.activeElement).toBe(button);
        send({ type, css: '' });
        expect(present()).toHaveLength(0);
        expect(doc.querySelector('button')).toBe(button);
        expect(button.textContent).toBe('Clicks: 1');
        dom.window.close();
    });

    it('ignores a props message that does not come from the parent window', async () => {
        const { dom } = loadFrame(await compile(COUNTER), { label: 'Clicks' });
        const doc = dom.window.document;
        await until(() => doc.querySelector('button') !== null);
        dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
            data: { type: 'bf-react-props', props: { label: 'Spoofed' } },
            source: null,
        }));
        await new Promise((r) => setTimeout(r, 50));
        expect(doc.querySelector('button')?.textContent).toBe('Clicks: 0');
        dom.window.close();
    });

    it('refuses an import outside the allowed list with a clear error', async () => {
        // The compiler already refuses it; a hand-made body proves the shim does too.
        const { dom, posted } = loadFrame('var x = require("lodash"); module.exports.default = function () { return null; };', {}, 'editor');
        await until(() => posted.some((m) => m.type === 'bf-react-error'));
        const err = posted.find((m) => m.type === 'bf-react-error');
        expect(err?.message).toContain('"lodash" is not available');
        expect(err?.message).toContain('react-dom/client');
        expect(dom.window.document.querySelector('.bf-react-error')?.textContent).toContain('lodash');
        dom.window.close();
    });

    it('a render error: reported, shown with its stack in editor mode, nothing rendered in public mode', async () => {
        const broken = await compile('export default function Broken() { throw new Error("kaput"); }');

        const editor = loadFrame(broken, {}, 'editor');
        await until(() => editor.posted.some((m) => m.type === 'bf-react-error'));
        expect(editor.posted.find((m) => m.type === 'bf-react-error')?.message).toBe('kaput');
        await until(() => editor.dom.window.document.querySelector('#root .bf-react-error') !== null);
        expect(editor.dom.window.document.querySelector('#root .bf-react-error pre')?.textContent).toContain('Error');
        editor.dom.window.close();

        const pub = loadFrame(broken, {}, 'public');
        await until(() => pub.posted.some((m) => m.type === 'bf-react-error'));
        await new Promise((r) => setTimeout(r, 30));
        expect(pub.dom.window.document.getElementById('root')?.innerHTML).toBe('');
        expect(pub.dom.window.document.querySelector('.bf-react-error')).toBeNull();
        pub.dom.window.close();
    });

    it('only a failed render is a failed draw; an error after it drew is an error but not one, and a good render says it drew', async () => {
        const broken = loadFrame(await compile('export default function Broken() { throw new Error("kaput"); }'), {}, 'public');
        await until(() => broken.posted.some((m) => m.type === 'bf-react-render-failed'));
        expect(broken.posted.find((m) => m.type === 'bf-react-render-failed')).toEqual({ type: 'bf-react-render-failed', message: 'kaput' });
        expect(broken.posted.some((m) => m.type === 'bf-react-drawn')).toBe(false);
        broken.dom.window.close();

        const rejects = loadFrame(await compile('export default function Fine() { setTimeout(() => { throw new Error("later"); }, 0); return <p>fine</p>; }'), {}, 'public');
        await until(() => rejects.posted.some((m) => m.type === 'bf-react-error'));
        await until(() => rejects.posted.some((m) => m.type === 'bf-react-drawn'));
        expect(rejects.posted.some((m) => m.type === 'bf-react-render-failed')).toBe(false);
        rejects.dom.window.close();
    });

    it('sealed: renders nothing before the parent posts its data, then the data, and emit() posts an event', async () => {
        const source = `
export default function Picker({ rows, emit }: { rows: string[]; emit: (e: string, v: unknown) => void }) {
  return <ul>{rows.map((r) => <li key={r}><button type="button" onClick={() => emit('pick', { name: r })}>{r}</button></li>)}</ul>;
}`;
        const { dom, posted } = loadFrame(await compile(source), { rows: ['in the document'] }, 'public', 'sealed');
        const doc = dom.window.document;
        await new Promise((r) => setTimeout(r, 50));
        expect(doc.getElementById('root')?.innerHTML).toBe('');
        expect(posted.some((m) => m.type === 'bf-react-error')).toBe(false);

        dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
            data: { type: 'bf-react-props', props: { rows: ['Ada', 'Bob'] } },
            source: dom.window,
        }));
        await until(() => doc.querySelectorAll('button').length === 2);
        (doc.querySelectorAll('button')[1] as HTMLButtonElement).click();
        await until(() => posted.some((m) => m.type === 'bf-react-event'));
        expect(posted.find((m) => m.type === 'bf-react-event')).toEqual({ type: 'bf-react-event', event: 'pick', value: { name: 'Bob' }, id: 1 });
        dom.window.close();
    });

    it('sealed with log: console.error, console.warn and a render error go to the parent as bf-react-log, capped; without log nothing does', async () => {
        const source = `
export default function Noisy({ rows }: { rows: string[] }) {
  console.error('rows missing', { n: rows.length });
  console.warn('x'.repeat(900));
  for (let i = 0; i < 60; i += 1) console.error('again', i);
  if (rows.length > 0) throw new Error('kaput');
  return <p>ok</p>;
}`;
        const compiled = await compile(source);
        const send = (dom: { window: Window & typeof globalThis }) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
            data: { type: 'bf-react-props', props: { rows: ['a'] } },
            source: dom.window,
        }));

        const logged = loadFrame(compiled, {}, 'public', 'sealed', true);
        send(logged.dom);
        await until(() => logged.posted.some((m) => m.type === 'bf-react-error'));
        const lines = logged.posted.filter((m) => m.type === 'bf-react-log');
        expect(lines[0]).toEqual({ type: 'bf-react-log', level: 'error', text: 'rows missing {"n":1}' });
        expect(lines[1]).toMatchObject({ type: 'bf-react-log', level: 'warn' });
        expect(String(lines[1].text).length).toBe(500);
        expect(lines.length).toBe(50);
        logged.dom.window.close();

        const quiet = loadFrame(compiled, {}, 'public', 'sealed');
        send(quiet.dom);
        await until(() => quiet.posted.some((m) => m.type === 'bf-react-error'));
        expect(quiet.posted.some((m) => m.type === 'bf-react-log')).toBe(false);
        quiet.dom.window.close();
    });

    it('sealed: await emit() settles with the parent\'s answer for its id; a block that ignores it runs as before', async () => {
        const source = `
import { useState } from 'react';
export default function Saver({ emit }: { emit: (e: string, v?: unknown) => Promise<{ ok: boolean }> }) {
  const [state, setState] = useState('idle');
  const save = async () => { setState('saving'); const r = await emit('save', { n: 1 }); setState(r.ok ? 'saved' : 'failed'); };
  return <div><button id="save" type="button" onClick={save}>save</button><button id="fire" type="button" onClick={() => emit('ping')}>ping</button><output>{state}</output></div>;
}`;
        const { dom, posted } = loadFrame(await compile(source), {}, 'public', 'sealed');
        const doc = dom.window.document;
        const send = (data: unknown) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data, source: dom.window }));
        send({ type: 'bf-react-props', props: {} });
        await until(() => doc.getElementById('save') !== null);
        const output = () => doc.querySelector('output')?.textContent;

        (doc.getElementById('save') as HTMLButtonElement).click();
        await until(() => output() === 'saving');
        const event = posted.find((m) => m.type === 'bf-react-event') as Posted & { id: number };
        expect(event).toEqual({ type: 'bf-react-event', event: 'save', value: { n: 1 }, id: 1 });

        // Only the parent, and only the id it asked under, settles it.
        dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'bf-react-result', id: 1, ok: true }, source: null }));
        send({ type: 'bf-react-result', id: 2, ok: true });
        await new Promise((r) => setTimeout(r, 30));
        expect(output()).toBe('saving');
        send({ type: 'bf-react-result', id: event.id, ok: true });
        await until(() => output() === 'saved');

        (doc.getElementById('save') as HTMLButtonElement).click();
        await until(() => posted.filter((m) => m.type === 'bf-react-event').length === 2);
        send({ type: 'bf-react-result', id: 2, ok: false });
        await until(() => output() === 'failed');

        // Fire and forget, the way every block before this one used emit: nothing breaks.
        (doc.getElementById('fire') as HTMLButtonElement).click();
        await until(() => posted.filter((m) => m.type === 'bf-react-event').length === 3);
        expect(posted.some((m) => m.type === 'bf-react-error')).toBe(false);
        dom.window.close();
    });

    it('a website frame has no emit and takes no answers', async () => {
        const { dom, posted } = loadFrame(await compile(COUNTER), { label: 'Clicks' });
        const doc = dom.window.document;
        await until(() => doc.querySelector('button') !== null);
        dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'bf-react-result', id: 1, ok: true }, source: dom.window }));
        await new Promise((r) => setTimeout(r, 30));
        expect(doc.querySelector('button')?.textContent).toBe('Clicks: 0');
        expect(posted.some((m) => m.type === 'bf-react-error')).toBe(false);
        dom.window.close();
    });
});
