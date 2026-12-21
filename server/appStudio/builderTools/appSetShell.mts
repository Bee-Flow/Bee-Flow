/**
 * App Studio builder tool app_set_shell (tools/app_set_shell.js): the shell options of
 * definition.nav (navShell.mts): the nav style, a hidden top bar, the app's own links, a footer
 * line and the brand. Appearance and brand accept partial changes. Null clears
 * an option. Echo the stored settings without link or logo destinations.
 */

import { menuReply } from '../builderPrompt/menuReadback.mts';
import { isObject } from '../code/codeComponents.mts';
import { patchMenuAppearance } from '../../shared/appDefinition/menuAppearance.mts';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const ops = nodeRequire('../definitionOps.js') as { updateNav: (def: unknown, patch: Record<string, unknown> | null) => unknown };
const { adoptCanonical } = nodeRequire('./shared.js') as { adoptCanonical: (wrap: DraftWrap, next: unknown, result: Record<string, unknown>) => Record<string, unknown> };
const { NAV_STYLES, NAV_DEFAULT_STYLE } = nodeRequire('../appDesignSpec.js') as { NAV_STYLES: readonly string[]; NAV_DEFAULT_STYLE: string };

type DraftWrap = { def: Record<string, unknown> };

export const SHELL_KEYS: readonly string[] = Object.freeze(['style', 'header', 'items', 'footerText', 'brand', 'appearance']);

// A reorder or label change should never require a model to copy an external URL.
function keepTargets(items: unknown[], stored: unknown) {
    const links = Array.isArray(stored) ? stored.filter(isObject) : [];
    return items.map(item => {
        if (!isObject(item) || typeof item.id !== 'string') return item;
        const prior = links.find(link => link.id === item.id);
        if (!prior) return item;
        const target = item.screenId === undefined && item.url === undefined ? prior : { icon: prior.icon };
        return { ...target, ...item };
    });
}

function suppliedSettings(args: Record<string, unknown> | null | undefined) {
    const patch: Record<string, unknown> = {};
    for (const key of SHELL_KEYS) {
        if (!args || args[key] === undefined) continue;
        patch[key] = key === 'style' && args[key] === null ? NAV_DEFAULT_STYLE : args[key];
    }
    return patch;
}

export function apply(draftWrap: DraftWrap, args: Record<string, unknown> | null | undefined): Record<string, unknown> {
    const patch = suppliedSettings(args);
    if (!Object.keys(patch).length) {
        return { error: `Pass at least one of: ${SHELL_KEYS.join(', ')}.`, _fixHint: 'e.g. app_set_shell { header: "hidden" } or { style: "none" }.' };
    }
    if (typeof patch.style === 'string' && !NAV_STYLES.includes(patch.style)) {
        return { error: `Unknown style ${JSON.stringify(patch.style)}. Legal: ${NAV_STYLES.join(', ')}.`, _fixHint: 'Pick one of the listed styles.' };
    }
    const nav = draftWrap.def.nav && typeof draftWrap.def.nav === 'object' ? draftWrap.def.nav as Record<string, unknown> : {};
    if (Array.isArray(patch.items)) patch.items = keepTargets(patch.items, nav.items);
    if (isObject(patch.brand) && isObject(nav.brand)) patch.brand = { ...nav.brand, ...patch.brand };
    if ('appearance' in patch) {
        const problems: string[] = [];
        patch.appearance = patchMenuAppearance(nav.appearance, patch.appearance, key => problems.push(key || 'appearance'));
        if (problems.length) return {
            error: 'Invalid menu settings: ' + problems.slice(0, 6).join(', ').slice(0, 180),
            _fixHint: 'Use only app_set_shell appearance options, six-digit hex colours and integer sizes within the given ranges. The menu is unchanged.',
        };
    }
    const next = ops.updateNav(draftWrap.def, { ...nav, ...patch });
    const result = adoptCanonical(draftWrap, next, {});
    if (result.error) return result;
    result.nav = menuReply(draftWrap.def.nav);
    return result;
}
