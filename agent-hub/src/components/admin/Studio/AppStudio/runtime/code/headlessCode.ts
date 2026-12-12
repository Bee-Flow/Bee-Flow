import type { FakeCall, FakeMocks } from './fakeBroker';

/**
 * One code component drawn on its own in the headless renderer (server appStudio/code/codeRender.mts):
 * what the mount payload's `code` brings, kept for the one tree the headless page renders.
 *
 *   appId      the app the build belongs to (the headless page has no data scope of its own)
 *   artifacts  the bundle of the pinned build, by its reference: the page has no network, so the
 *              frame gets it from here instead of the artifacts route
 *   runtime    the text of the frame's runtime, loaded once before the first render
 *   mocks      the fake broker's answers (./fakeBroker.ts)
 *
 * The calls the component makes are kept in `window.__bfCodeCalls`, and whether its frame drew in
 * `window.__bfCodeDraw` (noteHeadlessDraw); the render service waits for the second and reads both
 * back (server services/appStudioRenderCode.mts). Outside the headless page this is never set, and
 * every code component draws as before.
 */

export interface HeadlessCode { appId: string; artifacts: Record<string, string>; runtime: string | null; mocks: FakeMocks }

declare global {
    interface Window { __bfCodeCalls?: FakeCall[]; __bfCodeDraw?: { ok: boolean; message?: string } }
}

let current: HeadlessCode | null = null;
let calls: FakeCall[] = [];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Read the payload's `code`; null (and nothing kept) when it is not one. */
export function setHeadlessCode(raw: unknown, runtime: string | null): HeadlessCode | null {
    if (!isObj(raw) || typeof raw.appId !== 'string' || !isObj(raw.artifacts)) return null;
    const artifacts: Record<string, string> = {};
    for (const [ref, text] of Object.entries(raw.artifacts)) if (typeof text === 'string') artifacts[ref] = text;
    current = { appId: raw.appId, artifacts, runtime, mocks: isObj(raw.mocks) ? raw.mocks as FakeMocks : {} };
    calls = [];
    if (typeof window !== 'undefined') window.__bfCodeCalls = calls;
    return current;
}

export function headlessCode(): HeadlessCode | null {
    return current;
}

/** The calls recorded so far, the list the fake broker appends to. */
export function headlessCalls(): FakeCall[] {
    return calls;
}

/**
 * The component's frame said it drew, or failed to draw: the render service waits for this before
 * it reads the page (server services/appStudioRenderCode.mts settle). Only on the headless page.
 */
export function noteHeadlessDraw(outcome: { ok: true } | { ok: false; message: string }): void {
    if (!current || typeof window === 'undefined') return;
    window.__bfCodeDraw = outcome.ok ? { ok: true } : { ok: false, message: outcome.message.slice(0, 300) };
}

/** For tests: forget what was set. */
export function _resetHeadlessCode(): void {
    current = null;
    calls = [];
}
