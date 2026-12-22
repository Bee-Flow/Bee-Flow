/**
 * Render only the immutable candidate in Studio's component sandbox. No live
 * rows, secret values, application actions, callbacks or cookie-bearing page.
 * A smoke check catches a broken mount. It never counts as a published test.
 */
import { isDeepStrictEqual } from 'node:util';
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import { frameAppData } from '../builderPrompt/appDataFrame.mts';
import { codeComponentNodes, isObject } from '../code/codeComponents.mts';
import { touchedComponents } from '../code/componentImpact.mts';
import { renderCodeComponent } from '../code/codeRender.mts';
import { STRUCTURE_REPAIR } from '../code/projectStructure.mts';
import { visualDeclarations } from '../code/visualProject.mts';
import { visualDraft, type VisualDraft, type VisualRender } from '../code/visualDraft.mts';
import { defaultStore } from '../appTests/runTests.mts';
import { editableDraftControls, failedDraftResults, failedSavedChecks, verifyVisualTests } from './visualChecks.mts';
import { changedProbe, interactionRepairNote, noteInteraction } from './interactionChecks.mts';
import { renderComponent } from '../code/codeTools.mts';
import { claimPreview, previewsLeft } from './previewBudget.mts';
import type { BuilderDraft } from '../builderTools.js';

type Obj = Record<string, unknown>;

/** Ordinary Studio tools also edit placements. A title alone does not affect a component. */
export function visualChange(draft: VisualDraft, def: Obj) {
    return draft.visual || !isDeepStrictEqual(draft.original.codeComponents, def.codeComponents)
        || !isDeepStrictEqual(codeComponentNodes(draft.original), codeComponentNodes(def));
}

const revisionOf = (def: Obj) => hashDefinition([def.code, def.codeComponents, codeComponentNodes(def), def.theme, def.design]);

/** Record a deliberate app_code_render so an identical candidate is not drawn twice. */
export function notePreview(draft: VisualDraft, def: Obj, args: Obj, reply: Obj) {
    if (typeof args?.component !== 'string' || reply.previewReserved || reply.previewSpent || reply.previewRepeated) return;
    const name = args.component;
    if (reply.drawn === true) draft.renders.set(name, { revision: revisionOf(def) });
    else if (reply.unavailable && !draft.renders.get(name)?.diagnostic) {
        draft.renders.set(name, { revision: revisionOf(def), unavailable: true });
    }
}

function sample(prop: Obj) {
    if (prop.type === 'binding' || prop.type === 'stringList') return [];
    if (prop.type === 'number' || prop.type === 'int') return 0;
    if (prop.type === 'boolean') return false;
    if (prop.type === 'enum' && Array.isArray(prop.values)) return prop.values[0];
    return 'Sample';
}

function samples(decl: Obj) {
    const values: Obj = {};
    for (const [name, prop] of Object.entries(isObject(decl.props) ? decl.props : {})) {
        if (!isObject(prop) || prop.default !== undefined) continue;
        if (prop.required || prop.type === 'binding') values[name] = sample(prop);
    }
    return values;
}

async function draw(wrap: BuilderDraft, name: string, decl: Obj, revision: string): Promise<VisualRender> {
    if (claimPreview(wrap)) return { revision, unavailable: true };
    const app = { id: String(wrap.appId), userId: wrap.userId, organizationId: wrap.orgId };
    const shot = await renderCodeComponent({ app, def: wrap.def, component: name, values: samples(decl), mocks: {} });
    if (!shot.ok) return shot.code === 'unavailable' && !shot.renderFailed
        ? { revision, unavailable: true } : { revision, diagnostic: shot.reason };
    return { revision, diagnostic: shot.errors[0] || (shot.interaction ? 'The interaction did not finish.' : undefined) };
}

async function coveredByTests(appId: string, draft: VisualDraft) {
    const checks = await defaultStore().listTests(appId, { kinds: ['component'] });
    const covered = new Set(checks.map(t => t.targetKey));
    for (const { next } of draft.tests.values()) if (next.kind === 'component') covered.add(next.targetKey);
    return covered;
}

export async function checkPreviews(wrap: BuilderDraft, draft: VisualDraft, tested?: Set<string>) {
    const appId = String(wrap.appId);
    const covered = tested ?? await coveredByTests(appId, draft);
    const changed = await touchedComponents(appId, draft.original, wrap.def);
    const revision = revisionOf(wrap.def);
    let unavailable = false;
    for (const [name, decl] of visualDeclarations(wrap.def)) {
        if (!changed.has(name) || covered.has(name)) continue;
        const previous = draft.renders.get(name);
        const result = previous?.revision === revision ? previous : await draw(wrap, name, decl, revision);
        // Exhausting the render budget can never erase a known failed draw.
        if (previous?.diagnostic && result.unavailable) return { name, failed: previous };
        draft.renders.set(name, result);
        if (result.diagnostic) return { name, failed: result };
        if (result.unavailable) unavailable = true;
    }
    return { unavailable, changed };
}

/** Even a rejected first creation gets one chance to be reorganised. */
export function structureRepairNote(wrap: BuilderDraft) {
    const draft = visualDraft(wrap);
    if (!draft || draft.stopped || draft.structureAsked || !Array.from(draft.errors.values()).includes('structure')) return null;
    draft.structureAsked = true;
    return STRUCTURE_REPAIR;
}

/** A change may have broken a previously passing check without the assistant
 * calling app_run_tests. Run the same isolated checks used by the save gate.
 * The gate reuses only results matching the exact test and app revisions. */
async function reviewChecks(wrap: BuilderDraft, draft: VisualDraft, report: (result: Obj) => void) {
    if (draft.probes.size) return;
    // A changed visual revision must be checked again even if the model
    // stopped after its repair. Never clear a rejected tool call this way.
    if (draft.errors.size && !(draft.errors.size === 1 && draft.errors.has('tests')
        && draft.failedReview && draft.failedReview !== revisionOf(wrap.def))) return;
    const run = await verifyVisualTests(wrap, draft);
    if (run.result) report(run.result);
    if (run.conflict) return;
    if (run.revisions) {
        draft.errors.delete('tests');
        delete draft.failedReview;
        return;
    }
    draft.errors.set('tests', 'tests');
}

function checkInstructions(draft: VisualDraft) {
    const notes = [];
    const interactions = draft.probes.size ? interactionRepairNote(draft) : null;
    if (interactions) notes.push(interactions);
    const saved = failedSavedChecks(draft);
    if (saved.length) notes.push('[STUDIO CHECKS] Previous interaction checks failed on the proposal. Fix the component. '
        + 'Read its file with app_code_read to see the exact control names to preserve. Keep the existing behaviour and visible results. '
        + 'Never replace, loosen or delete a saved check. Re-run app_run_tests with only the listed ids after the fix. Nothing was saved.\n'
        + frameAppData('app_run_tests', JSON.stringify(saved)));
    const controls = editableDraftControls(draft);
    if (controls.length) notes.push('[STUDIO CONTROL] These new private tests could not use a control. '
        + 'Check its accessible name with app_code_render. If the component changed, run app_run_tests again first. '
        + 'For a wrong label use app_upsert_test with the same test and only correct that click or fill label. '
        + 'Keep every assertion. Run app_run_tests again. Saved tests cannot be rewritten. Nothing is saved yet.\n'
        + frameAppData('app_upsert_test', JSON.stringify(controls.slice(0, 4))));
    const results = failedDraftResults(draft);
    if (results.length) notes.push('[STUDIO RESULT] The interaction ran but did not show the expected result in the new test. '
        + 'Fix the component, not the test. An isolated preview does not update props after an event. '
        + 'Use local React state for immediate selection and clearing when appropriate. Keep the existing event and app wiring. '
        + 'Keep the device, steps and expectations unchanged. Run app_run_tests again with only the listed ids. No design has been saved.\n'
        + frameAppData('app_run_tests', JSON.stringify(results)));
    if (notes.length && !interactions) draft.repairs++;
    return notes.length ? notes.join('\n') : null;
}

/** The assistant can fix the code and then try to finish without verifying
 * the repair. Replay the exact failed journey on the new bundle, at most
 * once per candidate. Never change a label, expectation, role or fixture. */
export async function recheckChangedPreviews(wrap: BuilderDraft) {
    const draft = visualDraft(wrap);
    if (!draft?.probes.size || draft.stopped || draft.errors.size || wrap.buildRole === 'builder' || draft.version !== wrap.version) return;
    for (const [key, probe] of [...draft.probes]) {
        if (draft.probes.get(key) !== probe || !previewsLeft(wrap)) continue;
        const args = changedProbe(probe, wrap.def);
        if (!args) continue;
        const result = await renderComponent(wrap, args);
        if (result.error || result.unavailable || result.previewRepeated) continue;
        noteInteraction(draft, args, result, wrap.def);
        notePreview(draft, wrap.def, args, result);
    }
}

/** Give the model one repair prompt per broken revision, at most two per turn.
 * The commit gate independently checks the last proposal, including on budget exhaustion. */
export async function visualRepairNote(wrap: BuilderDraft, report: (result: Obj) => void) {
    const draft = visualDraft(wrap);
    if (!draft || draft.stopped || draft.repairs >= 2 || !visualChange(draft, wrap.def)) return null;
    if (Array.from(draft.errors.values()).some(kind => kind !== 'tests')) return null;
    await reviewChecks(wrap, draft, report);
    if (draft.probes.size || draft.errors.size) {
        const note = checkInstructions(draft);
        if (note && draft.errors.has('tests')) draft.failedReview = revisionOf(wrap.def);
        return note;
    }
    const { name, failed } = await checkPreviews(wrap, draft);
    if (!failed || failed.asked) return null;
    failed.asked = true;
    draft.repairs += 1;
    const detail = frameAppData('app_code_render', String(failed.diagnostic).slice(0, 480));
    return '[STUDIO PREVIEW] ' + name + ' failed to render in isolation. Nothing was saved. '
        + 'Read the proposed source, repair the render error, and verify it again. Keep the requested features.\n' + detail;
}
