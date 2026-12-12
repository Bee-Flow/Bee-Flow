/**
 * The places of an app that read a field, named the way the person knows them, for the change route
 * of that field (./fieldChangeRoute.mts): what the wizard lists before the start, what the switch
 * moved, and what it could not move.
 *
 *   component  a node of a screen that binds, names or computes with the field (./fieldRefs.mts)
 *   action     an action whose steps write, filter on or compute with it
 *   measure    a measure of the data model over it, also of another table through a relation
 *   code       a code component on the table whose code names the field: its binding moves, its
 *              code reads fields by name and does not
 *   test       a saved test of an action that writes the table, with an expectation on what that
 *              action wrote or answered for the field (`wouldWrite.items[0].values.<field>`,
 *              `steps[1].result.<field>`)
 *
 * `moves` says whether the switch moves a place: placesWithMoves runs the switch on a copy and
 * looks again. After the switch every place that still reads the old field is left, whatever its
 * kind; a code component or a test the owner says they changed (`handled`) no longer holds the
 * finish, since a word in code or a test cannot be told apart from another use of it.
 * Pure, apart from the readers the route hands in. No value of a row is read.
 */

import { fieldRefsOf } from './fieldRefs.mts';
import { BINDING_KINDS, actionsOf, bindingsIn, isObject, listOf, textOf, walkNodes, walkSteps } from './defWalk.mts';
import type { Obj } from './defWalk.mts';
import { measureSlots, slotModel, slotOnTable } from './fieldSlots.mts';
import { switchDefinition, switchMeasures } from './definitionSwitch.mts';
import { actionValue, measureValue, nameBook, screenValue } from './names.mts';
import type { NameBook } from './names.mts';
import { englishOf, msg } from './say.mts';
import type { Msg, MsgValue } from './say.mts';

export type PlaceKind = 'component' | 'action' | 'measure' | 'code' | 'test';
/** One place that reads the field: `moves` when the switch moves it; `why` what the person does when it does not. */
export type Place = { kind: PlaceKind; id: string; name: MsgValue; moves: boolean; why?: Msg };

export type FieldSpot = { tableId: string; tableKey: string; fieldId: string; fieldKey: string };
/** A saved test as the places read it: its name, what it tests (`{ actionId }`) and the spec it runs. */
export type PlaceTest = { id: string; name: string; spec: unknown; target?: unknown };
/** The text of each code component's files by its name; null when the code could not be read. */
export type CodeTexts = Record<string, string> | null;

export type PlacesInput = { def: unknown; model: unknown; spot: FieldSpot; code: CodeTexts; tests: PlaceTest[] };

/** The words of a text (code, a test's spec) as plain string pieces: a field key is one of them or not. */
export function namesWord(text: string, word: string): boolean {
    let at = text.indexOf(word);
    const part = (c: string | undefined): boolean => !!c && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_' || c === '$');
    while (at >= 0) {
        if (!part(text[at - 1]) && !part(text[at + word.length])) return true;
        at = text.indexOf(word, at + 1);
    }
    return false;
}

/** "Kanban", as the editor's component list names the type; the type itself without a word. */
function typeWord(type: string): MsgValue {
    const key = `studio_editor.components.${type}.label`;
    return englishOf(msg(key)) === key ? type : msg(key);
}

function componentName(node: Obj, screenId: string, book: NameBook): Msg {
    const props = isObject(node.props) ? node.props : {};
    const own = [props.label, props.title, props.text].map(textOf).find((x) => x.trim()) ?? '';
    return msg('studio_tests.fc_place_component', { component: own ? `“${own.trim()}”` : typeWord(textOf(node.type)), screen: screenValue(screenId, book) });
}

const isTable = (ref: unknown, spot: FieldSpot): boolean => ref === spot.tableId || ref === spot.tableKey;

/** The code components placed on a screen that read the table (a binding of theirs, or the table their schema declares). */
function codeComponentsOn(def: unknown, spot: FieldSpot): Array<{ name: string; node: Obj; screenId: string }> {
    const decls = isObject(def) && isObject(def.codeComponents) ? def.codeComponents : {};
    const declaresTable = (name: string): boolean => {
        const props = isObject(decls[name]) && isObject((decls[name] as Obj).props) ? (decls[name] as Obj).props as Obj : {};
        return Object.values(props).some((p) => isObject(p) && isObject(p.shape) && isTable(p.shape.table, spot));
    };
    const out: Array<{ name: string; node: Obj; screenId: string }> = [];
    walkNodes(def, ({ node, screenId }) => {
        if (node.type !== 'code_component') return;
        const props = isObject(node.props) ? node.props : {};
        const name = textOf(props.component);
        if (!name) return;
        const bound = bindingsIn(props).some(({ binding }) => BINDING_KINDS.has(String(binding.kind)) && isTable(binding.tableId, spot));
        if (bound || declaresTable(name)) out.push({ name, node, screenId });
    });
    return out;
}

function codePlaces(input: PlacesInput, book: NameBook): Place[] {
    const decls = isObject(input.def) && isObject(input.def.codeComponents) ? input.def.codeComponents : {};
    const seen = new Set<string>();
    const out: Place[] = [];
    for (const { name, screenId } of codeComponentsOn(input.def, input.spot)) {
        if (seen.has(name)) continue;
        seen.add(name);
        const text = input.code ? input.code[name] ?? '' : null;
        // Code that could not be read counts as naming the field: the finish must not guess.
        if (text !== null && !namesWord(text, input.spot.fieldKey)) continue;
        const label = isObject(decls[name]) ? textOf((decls[name] as Obj).label).trim() : '';
        out.push({
            kind: 'code', id: name, moves: false,
            name: msg('studio_tests.fc_place_code', { name: label || name, screen: screenValue(screenId, book) }),
            why: msg('studio_tests.fc_why_code', { field: input.spot.fieldKey }),
        });
    }
    return out;
}

function measurePlaces(model: unknown, spot: FieldSpot, book: NameBook): Place[] {
    const m = slotModel(model);
    const old = (v: unknown): boolean => v === spot.fieldKey || v === spot.fieldId;
    const reads = (measure: Obj, i: number): boolean => {
        const agg = isObject(measure.agg) ? measure.agg : {};
        if (isTable(measure.table, spot) && typeof agg.expr === 'string' && namesWord(agg.expr, spot.fieldKey)) return true;
        return measureSlots(m, measure, `measures[${i}]`).some((s) => slotOnTable(s, spot.tableId, spot.tableKey) && old(s.field));
    };
    const measures = isObject(model) ? listOf(model.measures) : [];
    return measures.flatMap((measure, i) => (isObject(measure) && reads(measure, i)
        ? [{ kind: 'measure' as const, id: textOf(measure.id) || textOf(measure.key), name: msg('studio_tests.fc_place_measure', { name: measureValue(textOf(measure.key) || textOf(measure.id), book) }), moves: true }]
        : []));
}

/** The names of a path (`steps[0].result["a b"]` is steps, 0, result, a b). */
function pathNames(path: string): string[] {
    const out: string[] = [];
    let cur = '';
    const push = (): void => {
        const quoted = cur.length > 1 && (cur[0] === '"' || cur[0] === "'") && cur[cur.length - 1] === cur[0];
        if (cur) out.push(quoted ? cur.slice(1, -1) : cur);
        cur = '';
    };
    for (const ch of path) {
        if (ch === '.' || ch === '[' || ch === ']') push();
        else cur += ch;
    }
    push();
    return out;
}

/** The walker paths of the steps of an action that write or read the table. */
function stepsOnTable(def: unknown, actionId: string, spot: FieldSpot): string[] {
    const action = actionsOf(def).find(([id]) => id === actionId)?.[1];
    if (!action) return [];
    const out: string[] = [];
    walkSteps(action, (step, path) => {
        if (isTable(step.tableId, spot) || Object.values(step).some((v) => isObject(v) && isTable(v.tableId, spot) && isObject(v.mapping))) out.push(path);
    });
    return out;
}

/**
 * An expectation names the field when it reads what a step on the table wrote or answered:
 * `wouldWrite.items[n].values.<field>` (the action writes the table), or `<step>.result…<field>` /
 * `<step>.…values.<field>` of a step on the table; also such a path that ends at `values` or
 * `result` and compares with an object holding the field.
 */
function expectationNames(e: unknown, steps: readonly string[], key: string): boolean {
    if (!isObject(e)) return false;
    const path = textOf(e.path);
    const names = pathNames(path);
    let rest: string[] | null = names[0] === 'wouldWrite' ? names.slice(1) : null;
    if (!rest) {
        const step = steps.filter((p) => path === p || path.startsWith(`${p}.`) || path.startsWith(`${p}[`)).sort((a, b) => b.length - a.length)[0];
        rest = step ? pathNames(path.slice(step.length)) : null;
    }
    if (!rest) return false;
    const at = Math.max(rest.indexOf('values'), rest.indexOf('result'));
    if (at < 0) return false;
    if (rest.slice(at + 1).includes(key)) return true;
    return rest.length === at + 1 && isObject(e.value) && Object.hasOwn(e.value, key);
}

function testPlaces(def: unknown, tests: PlaceTest[], spot: FieldSpot): Place[] {
    return tests.filter((t) => {
        const actionId = isObject(t.target) ? textOf(t.target.actionId) : '';
        const steps = actionId ? stepsOnTable(def, actionId, spot) : [];
        const spec = isObject(t.spec) ? t.spec : {};
        return steps.length > 0 && listOf(spec.expect).some((e) => expectationNames(e, steps, spot.fieldKey));
    }).map((t) => ({
        kind: 'test' as const, id: t.id, name: msg('studio_tests.fc_place_test', { name: t.name }), moves: false,
        why: msg('studio_tests.fc_why_test', { field: spot.fieldKey }),
    }));
}

/** Every place of the definition, its model, its code and its tests that reads the field (see the header). */
export function placesOf(input: PlacesInput): Place[] {
    const { def, model, spot } = input;
    const book = nameBook(def, model);
    const refs = fieldRefsOf(def, model).filter((r) => r.table === spot.tableKey && r.field === spot.fieldKey);
    const nodes = new Map<string, { node: Obj; screenId: string }>();
    walkNodes(def, ({ node, screenId }) => { if (textOf(node.id)) nodes.set(textOf(node.id), { node, screenId }); });
    const code = codePlaces(input, book);
    const codeNodes = new Set(codeComponentsOn(def, spot).map((c) => textOf(c.node.id)));
    const out: Place[] = [];
    const seen = new Set<string>();
    const add = (p: Place): void => { const k = `${p.kind}:${p.id}`; if (!seen.has(k)) { seen.add(k); out.push(p); } };
    for (const r of refs) {
        if (r.nodeId && !codeNodes.has(r.nodeId)) {
            const at = nodes.get(r.nodeId);
            if (at) add({ kind: 'component', id: r.nodeId, name: componentName(at.node, at.screenId, book), moves: true });
        }
        if (r.actionId) add({ kind: 'action', id: r.actionId, name: actionValue(r.actionId, book), moves: true });
    }
    for (const p of [...measurePlaces(model, spot, book), ...code, ...testPlaces(def, input.tests, spot)]) add(p);
    return out;
}

const placeKey = (p: Place): string => `${p.kind}:${p.id}`;

/**
 * The places, each with whether the switch to `to` moves it: the switch runs on a copy of the draft
 * and the model, and a place that still reads the field after it does not move.
 */
export function placesWithMoves(input: PlacesInput, to: string): Place[] {
    const before = placesOf(input);
    const { spot } = input;
    const spec = { tableId: spot.tableId, tableKey: spot.tableKey, from: { id: spot.fieldId, key: spot.fieldKey }, to: { key: to } };
    const model = switchMeasures(input.model, spec).model;
    const def = switchDefinition(input.def, spec, input.model).definition;
    const left = new Set(placesOf({ ...input, def, model }).map(placeKey));
    return before.map((p) => ({ ...p, moves: !left.has(placeKey(p)) }));
}

/** The places the person still has to change before the finish: those the switch cannot move. */
export const unmovedOf = (places: Place[]): Place[] => places.filter((p) => !p.moves);

/** After the switch: what still reads the old field, less the code and tests the owner says they changed (`kind:id`). */
export const leftAfterSwitch = (places: Place[], handled: readonly string[] = []): Place[] => places.filter((p) => !((p.kind === 'code' || p.kind === 'test') && handled.includes(placeKey(p))));
