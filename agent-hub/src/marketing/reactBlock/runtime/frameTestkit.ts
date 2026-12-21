/**
 * Test kit: run a frame runtime bundle (virtual:cms-react-runtime, virtual:app-code-runtime) with
 * a compiled component in the frame document buildReactFrameDoc writes, inside a jsdom window that
 * executes its scripts the way the sandboxed frame does. Only tests import this.
 */
import { createRequire } from 'node:module';
import { buildReactFrameDoc, themeCss, readSiteTheme, type FrameMode, type FramePolicy } from '../frameDoc';

export type Posted = { type?: string; args?: unknown; height?: number; message?: string; stack?: string; event?: string; value?: unknown; level?: string; text?: string };

// jsdom ships no types of its own; this is the part the tests use.
interface JsdomOptions { runScripts: 'dangerously'; pretendToBeVisual: boolean; beforeParse: (w: Window) => void }
type JsdomCtor = new (html: string, opts: JsdomOptions) => { window: Window & typeof globalThis };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: JsdomCtor };

export interface FrameRun { runtime: string; compiled: string; props: Record<string, unknown>; mode?: FrameMode; policy?: FramePolicy; log?: boolean }

/** Load a frame document; every message the frame posts to its parent (here: itself) is collected. */
export function runFrame({ runtime, compiled, props, mode = 'public', policy = 'site', log = false }: FrameRun) {
    const posted: Posted[] = [];
    const html = buildReactFrameDoc({ runtime, compiled, theme: themeCss(readSiteTheme(null)), props, mode, policy, log });
    const dom = new JSDOM(html, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        beforeParse(window) {
            window.addEventListener('message', (e: MessageEvent) => posted.push(e.data as Posted));
        },
    });
    return { dom, posted };
}

/** Poll `check` every 10 ms until it holds, or fail after `ms`. */
export async function until(check: () => boolean, ms = 3000): Promise<void> {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > ms) throw new Error('timed out');
        await new Promise((r) => setTimeout(r, 10));
    }
}
