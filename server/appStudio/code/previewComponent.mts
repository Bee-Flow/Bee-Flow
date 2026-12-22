/** Validate simulated inputs before reserving a browser slot. All callers
 * pass through the usual code feature and owner gates in codeTools. */
import { readJourney, VIEWPORTS } from '../testJourney.mts';
import { renderCodeComponent, renderReport } from './codeRender.mts';
import { componentDecl, isObject } from './codeComponents.mts';
import { mockProblems, valueProblems } from './componentValues.mts';
import { placementOf } from './componentImpact.mts';
import { visualDraft } from './visualDraft.mts';
import { claimPreview, previousPreview } from '../builderTools/previewBudget.mts';
import type { CodeToolWrap } from './codeTools.mts';

type Obj = Record<string, unknown>;
const str = (v: unknown) => typeof v === 'string' ? v : '';
const fail = (error: string, _fixHint: string) => ({ error, _fixHint });

const unavailable = (wrap: CodeToolWrap) => visualDraft(wrap) ? { drawn: false, unavailable: true } : {};
function drawn(wrap: CodeToolWrap, shot: import('./codeRender.mts').CodeRenderOutcome) {
    if (!visualDraft(wrap)) return {};
    if (!shot.ok && shot.code === 'unavailable' && !shot.renderFailed) return unavailable(wrap);
    return { drawn: shot.ok && !shot.errors.length && !shot.interaction };
}

/** Reject a stale placement and malformed arguments before charging the browser. */
function previewInput(wrap: CodeToolWrap, a: Obj) {
    const name = str(a.component);
    const decl = componentDecl(wrap.def, name);
    if (!decl) return { ...fail(`No code component ${JSON.stringify(name)} is declared.`, 'Check app_code_list. Fix any rejected build before testing.'), invalidComponent: true };
    if (a.nodeId && !placementOf(wrap.def, name, str(a.nodeId))) {
        return { ...fail('Choose an enabled placement of this component.', 'Use its nodeId from app_code_screen or omit nodeId to test in isolation.'), invalidPlacement: true };
    }
    return validatedInput(wrap, a, name, decl);
}

function validatedInput(wrap: CodeToolWrap, a: Obj, name: string, decl: Obj) {
    if (a.values !== undefined && !isObject(a.values)) {
        return fail('values must be an object.', 'Send values, mocks, journey and viewport as separate fields. Omit values if the component needs none. No preview was run.');
    }
    const values = isObject(a.values) ? a.values : {};
    const wrong = [...valueProblems(decl, values, wrap.dataModel), ...mockProblems(decl, a.mocks)].map((p) => p.message);
    if (wrong.length) return fail(wrong.join(' '), 'Give each prop a value of its declared type (a binding prop a list of rows); mocks is { queries, events, vars } by declared name.');
    const journey = readJourney(a.journey, 'component');
    if ('error' in journey) return fail(journey.error, 'Name controls by their unique accessible label and fields by their label or placeholder.');
    return {
        component: name, nodeId: str(a.nodeId) || undefined, values, mocks: isObject(a.mocks) ? a.mocks : {},
        journey, viewport: VIEWPORTS.includes(str(a.viewport)) ? str(a.viewport) : 'desktop',
    };
}

export async function previewComponent(wrap: CodeToolWrap, a: Obj): Promise<Obj> {
    const input = previewInput(wrap, a);
    if ('error' in input) return input;
    const cache = previousPreview(wrap, ['component', wrap.appId, wrap.def, input], input);
    if (cache?.repeat) return cache.repeat;
    const spent = claimPreview(wrap, input);
    if (spent) return { ...spent, ...unavailable(wrap) };
    const app = { id: wrap.appId as string, userId: String(wrap.userId ?? ''), organizationId: wrap.orgId ?? null };
    const shot = await renderCodeComponent({ app, def: wrap.def, ...input });
    if (!shot.ok) return { content: `Not drawn: ${shot.reason}`, ...drawn(wrap, shot) };
    const result = { ...renderReport(input.component, shot, input.journey), ...drawn(wrap, shot) };
    if (!shot.errors.length) cache?.remember(result);
    return result;
}
