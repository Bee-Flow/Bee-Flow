// A pinned appearance (`theme.appearance: 'dark' | 'light'`) re-declares the platform ground inside the app.
// The status colours (and the ink words on a status chip) belong to that ground: a light app on the dark host
// must not show the dark theme's pale inks on white cards. app-tokens.css cannot alias another theme's value,
// so this pins its copies to the platform themes they come from.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string) => fs.readFileSync(path.resolve(here, file), 'utf8');
const STATUS = ['--success', '--warning', '--error', '--info', '--success-ink', '--warning-ink', '--error-ink', '--info-ink'];

function rulesOf(css: string): CSSStyleRule[] {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    const rules = Array.from(style.sheet?.cssRules || []).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule);
    style.remove();
    return rules;
}

/** The last declaration of `prop` among the rules whose selector list contains `selector` exactly. */
function platformValue(rules: CSSStyleRule[], selector: string, prop: string): string {
    let value = '';
    for (const rule of rules) {
        if (!rule.selectorText.split(',').some((s) => s.trim() === selector)) continue;
        const v = rule.style.getPropertyValue(prop).trim();
        if (v) value = v;
    }
    return value;
}

describe('pinned appearance status colours', () => {
    const platform = [...rulesOf(read('../../../../../index.css')), ...rulesOf(read('../../../../../themes.css'))];
    const app = rulesOf(read('./app-tokens.css'));
    const appValue = (appearance: string, prop: string) => platformValue(app, `html:not([data-theme="high-contrast"]):not([data-contrast="high"]) .app-runtime[data-app-appearance="${appearance}"]`, prop);

    it.each([
        ['dark', ':root'],
        ['light', '[data-theme="light"]'],
    ])('the %s appearance declares the status set of the matching platform theme', (appearance, selector) => {
        for (const prop of STATUS) {
            const expected = platformValue(platform, selector, prop);
            expect(expected, `${selector} ${prop}`).not.toBe('');
            expect(appValue(appearance, prop), `${appearance} ${prop}`).toBe(expected);
        }
    });
});
