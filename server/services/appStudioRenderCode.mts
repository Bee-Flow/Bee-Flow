/**
 * What a headless render of one code component (appStudio/code/codeRender.mts) reads back from the
 * page: the calls the component made to the fake broker (the headless runtime keeps them in
 * `window.__bfCodeCalls`) and the text its sealed frame shows. Null when the page drew no code
 * component on its own (every other screenshot).
 *
 * The frame is a srcdoc document of the page; its text is read through the browser's own frame
 * handle, never by loosening the frame's policy.
 */

import { componentWidth, visibleControlNames } from './appStudioRenderJourney.mts';
import type { Page } from 'playwright';

type Obj = Record<string, unknown>;
type FrameLike = { url(): string; evaluate<T>(fn: () => T): Promise<T> };
type PageLike = { evaluate<T>(fn: () => T): Promise<T>; frames(): FrameLike[]; waitForTimeout(ms: number): Promise<void>; waitForFunction(fn: () => unknown, arg?: unknown, opts?: { timeout?: number; polling?: number }): Promise<unknown> };

export const CODE_TEXT_MAX = 4000;
export const CODE_CALLS_MAX = 200;

/** The text of every srcdoc frame of the page, joined; cut at CODE_TEXT_MAX characters. */
async function frameText(page: PageLike): Promise<string> {
    const parts: string[] = [];
    for (const frame of page.frames()) {
        if (frame.url() !== 'about:srcdoc') continue;
        // Runs in the frame, where globalThis is its window.
        const text = await frame.evaluate(() => (globalThis as unknown as { document?: { body?: { innerText?: string } | null } }).document?.body?.innerText ?? '').catch(() => '');
        if (text) parts.push(text);
    }
    return parts.join('\n').slice(0, CODE_TEXT_MAX);
}

type Drawn = { ok: boolean; message?: string } | null;

/**
 * Let the page settle before the capture. A page that draws one code component on its own waits for
 * the component's frame to say it drew (or failed to draw: `window.__bfCodeDraw`, set by the headless
 * runtime), up to `maxMs`; every other page waits the fixed `settleMs`.
 */
export async function settle(page: PageLike, settleMs: number, maxMs: number): Promise<void> {
    const codeMode = await page.evaluate(() => Array.isArray((globalThis as { __bfCodeCalls?: unknown }).__bfCodeCalls)).catch(() => false);
    if (!codeMode) { await page.waitForTimeout(settleMs); return; }
    await page.waitForFunction(() => !!(globalThis as { __bfCodeDraw?: unknown }).__bfCodeDraw, undefined, { timeout: maxMs, polling: 100 }).catch(() => null);
}

/**
 * What the component did: its text, its calls, and whether its frame said it drew (`drawn` null when
 * it never said so). Null for a page that drew no code component on its own.
 */
export async function readCodeOutcome(page: PageLike & Pick<Page, 'frameLocator'>) {
    const calls = await page.evaluate(() => (globalThis as { __bfCodeCalls?: unknown }).__bfCodeCalls ?? null).catch(() => null);
    if (!Array.isArray(calls)) return null;
    const drawn = await page.evaluate(() => (globalThis as { __bfCodeDraw?: Drawn }).__bfCodeDraw ?? null).catch(() => null);
    const layout = drawn?.ok ? await componentWidth(page) : null;
    const controls = drawn?.ok ? await visibleControlNames(page) : [];
    return { text: await frameText(page), calls: (calls as Obj[]).slice(0, CODE_CALLS_MAX), drawn: drawn ?? null, ...(layout ? { layout } : {}), ...(controls.length ? { controls } : {}) };
}
