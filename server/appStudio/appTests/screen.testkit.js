'use strict';

/**
 * A stand-in for the headless browser page of a screen test (services/appStudioProbe.mts), for
 * tests that run the real runner on a real database without a browser: it draws the screen the way
 * the runtime does (a part with `visibleToRoles` is shown to those roles only), follows the journey
 * (a click on a part starts the action the part is wired to, through `onAction`, as the page does)
 * and answers what the page would. `look` is what the page's text and snapshot say; `stamp` the
 * renderer; `net` the requests the page tried to make.
 */

const PUBLIC_ROLE = 'public';

function partsOf(def, screenId, role) {
    const screen = def.screens.find((s) => s.id === screenId);
    const out = [];
    const walk = (nodes) => {
        for (const n of nodes || []) {
            if (Array.isArray(n.visibleToRoles) && n.visibleToRoles.length && role !== 'owner' && !n.visibleToRoles.includes(role)) continue;
            out.push(n);
            walk(n.children);
        }
    };
    for (const section of screen.sections || []) walk(section.children);
    return out;
}

/** The probe a test hands to `_setScreenProbe`; `calls` collects what it was asked. */
function fakeProbe({ look = 'screen text', stamp = 'stamp-1', net = [], calls = [] } = {}) {
    return async (input) => {
        calls.push({ screenId: input.screenId, role: input.viewer.role, viewport: input.viewport ?? 'desktop' });
        const nodesOf = () => partsOf(input.def, input.screenId, input.viewer.role).map((n) => ({ id: n.id, type: n.type, text: String(n.props?.label ?? '') }));
        const firstNodes = nodesOf();
        let vars = {};
        let failed = null;
        const typed = {};
        for (const [i, step] of (input.journey ?? []).entries()) {
            input.onStep?.(i, step);
            if ('fill' in step) { typed[step.fill] = step.value; continue; }
            if (!('click' in step)) continue;
            const node = partsOf(input.def, input.screenId, input.viewer.role).find((n) => n.id === step.click);
            if (!node) return { ok: true, text: look, snapshot: look, nodes: nodesOf(), firstNodes, net, actionFailed: null, stepFailure: { index: i, step, reason: `Step ${i + 1}: "${step.click}" is not on the screen.`, key: 'studio_tests.screen_step_no_node', values: { n: i + 1, node: step.click } }, stamp };
            const forms = Object.keys(typed).length ? { form: typed } : {};
            const reply = await input.onAction({ slot: node.onClick ?? node.onSubmit, forms, vars, ...(Object.keys(typed).length ? { formValues: typed } : {}) });
            vars = reply.vars;
            failed ??= reply.ok ? null : (reply.error ?? 'stopped');
        }
        return { ok: true, text: look, snapshot: look, nodes: nodesOf(), firstNodes, net, actionFailed: failed, stepFailure: null, stamp };
    };
}

module.exports = { fakeProbe, PUBLIC_ROLE };
