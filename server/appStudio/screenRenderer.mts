/**
 * The one door from App Studio to the headless screen renderer (services/appStudioRender.js): the
 * builder's app_screenshot (builderTools/inspectionTools.js) and a code component drawn on its own
 * (code/codeRender.mts) both reach it here, so the layer edge stays one require. Null when the
 * render service is not in this build.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type RenderScreen = (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
export type ScreenProbe = (input: import('../services/appStudioProbe.mts').ProbeInput) => Promise<import('../services/appStudioProbe.mts').ProbeOutcome>;

type RenderModule = { renderAppScreenshot?: RenderScreen; probeScreen?: ScreenProbe };

/** The render service, or null when it is not in this build: the one require of this door. */
function renderModule(): RenderModule | null {
    try {
        return nodeRequire('../services/appStudioRender') as RenderModule;
    } catch {
        return null;
    }
}

export function screenRenderer(): RenderScreen | null {
    const fn = renderModule()?.renderAppScreenshot;
    return typeof fn === 'function' ? fn : null;
}

/** The door to the screen tests' page (services/appStudioProbe.mts, reached through the render service): null when this build has none. */
export function screenProbe(): ScreenProbe | null {
    const fn = renderModule()?.probeScreen;
    return typeof fn === 'function' ? fn : null;
}

/** Headless renders one builder turn may start, app_screenshot and app_code_render together. */
export const MAX_RENDERS_PER_TURN = 8;
export const TURN_RENDERS_SPENT = `That is all ${MAX_RENDERS_PER_TURN} screenshots for this turn — the budget refills on the next one, so nothing is lost. Keep building: make the edits you already know you need, and open the next turn by shooting the screen you changed to confirm it.`;

/**
 * Take one render of this turn's budget (kept on the turn's draft wrap). Null when taken; else the
 * sentence to answer with. Over MCP each call is its own turn: the MCP endpoint holds its own budget.
 */
export function takeTurnRender(wrap: { _screenshotsThisTurn?: number }): string | null {
    const used = wrap._screenshotsThisTurn || 0;
    if (used >= MAX_RENDERS_PER_TURN) return TURN_RENDERS_SPENT;
    wrap._screenshotsThisTurn = used + 1;
    return null;
}
