/**
 * Component tests operate only in the inner sandbox on the one-component preview page.
 * Labels are literal, strict Playwright matches. A duplicate target fails the test instead
 * of clicking an arbitrary row. The frame still has only the simulated broker.
 */
import type { FrameLocator, Page } from 'playwright';
import type { InteractionFailure, ProbeStep } from './appStudioProbe.mts';
import { widthOf } from '../shared/appCode/componentWidth.mts';

const STEP_TIMEOUT = 1800;

const componentFrame = (page: Pick<Page, 'frameLocator'>) =>
    page.frameLocator('[data-app-code-component="drawn"] iframe').frameLocator('iframe');

/** Measure the document in the component itself. Scrolling inside a table or a timeline is fine. */
export async function componentWidth(page: Pick<Page, 'frameLocator'>) {
    const root = componentFrame(page).locator('html');
    const size = await root.evaluate(el => ({ available: el.clientWidth, content: el.scrollWidth }), undefined, { timeout: STEP_TIMEOUT })
        .catch(() => null);
    return widthOf(size);
}

function clickable(frame: FrameLocator, name: string) {
    const options = { name, exact: true };
    return frame.getByRole('button', options)
        .or(frame.getByRole('tab', options))
        .or(frame.getByRole('radio', options))
        .or(frame.getByRole('checkbox', options))
        .or(frame.getByRole('switch', options))
        .or(frame.getByRole('menuitem', options));
}

function field(frame: FrameLocator, name: string) {
    return frame.getByLabel(name, { exact: true }).or(frame.getByPlaceholder(name, { exact: true }));
}

function targetOf(step: ProbeStep): string {
    if ('click' in step) return step.click;
    if ('fill' in step) return step.fill;
    if (!('waitFor' in step)) return '';
    return step.waitFor.node || step.waitFor.text || '';
}

async function interact(frame: FrameLocator, step: ProbeStep) {
    const timeout = STEP_TIMEOUT;
    if ('click' in step) return clickable(frame, step.click).click({ timeout });
    if ('fill' in step) {
        const input = field(frame, step.fill);
        if (await input.evaluate(el => el.tagName === 'SELECT', undefined, { timeout })) {
            await input.selectOption({ label: step.value }, { timeout });
        } else await input.fill(step.value, { timeout });
        return;
    }
    if (!('waitFor' in step)) throw new Error('File steps are only supported on native screens.');
    const { node, text } = step.waitFor;
    if (node) await clickable(frame, node).or(field(frame, node)).waitFor({ state: 'visible', timeout });
    if (text) await frame.getByText(text).filter({ visible: true }).first().waitFor({ state: 'visible', timeout });
}

/** No steps run on a normal screenshot, a failed mount or a page without the fake broker. */
export async function playComponentJourney(page: Page, journey: readonly ProbeStep[]): Promise<InteractionFailure | null> {
    if (!journey.length) return null;
    const ready = await page.evaluate(() => {
        const view = globalThis as { __bfCodeDraw?: { ok?: boolean }; __bfCodeCalls?: unknown };
        return view.__bfCodeDraw?.ok === true && Array.isArray(view.__bfCodeCalls);
    });
    if (!ready) return { index: 0, target: targetOf(journey[0]) };
    const frame = componentFrame(page);
    for (const [index, step] of journey.entries()) {
        try {
            await interact(frame, step);
        } catch {
            // A locator diagnostic can contain text from the page. Return only the declared test label.
            return { index, target: targetOf(step) };
        }
    }
    return null;
}

/** Hints for an isolated component only. The assistant otherwise sees no
 * names for icon-only buttons. Never collect field values, element ids or
 * HTML. The actual journey still resolves each target with strict matching. */
export async function visibleControlNames(page: Pick<Page, 'frameLocator'>): Promise<string[]> {
    const root = componentFrame(page).locator('html');
    return root.evaluate(el => {
        if (!el?.querySelectorAll) return [];
        const names: string[] = [];
        const controls = el.querySelectorAll('button, input, textarea, select, [role="button"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="menuitem"]');
        for (const control of Array.from(controls).slice(0, 100)) {
            if (names.length >= 24) break;
            if (control.closest('[hidden], [inert], [aria-hidden=true]') || !control.getClientRects().length) continue;
            if (control.ownerDocument.defaultView?.getComputedStyle(control).visibility !== 'visible') continue;
            const field = control.matches('input, textarea, select');
            const label = control.getAttribute('aria-label') || (field
                ? control.getAttribute('placeholder') : control.textContent);
            const text = label?.trim().replace(/\s+/gu, ' ');
            if (text && text.length <= 96) names.push(text);
        }
        return names;
    }, undefined, { timeout: STEP_TIMEOUT }).catch(() => []);
}
