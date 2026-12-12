/**
 * A change to the steps of a model table as a patch: the assistant sends the one step that changes,
 * the server builds the whole list from the saved steps. Changing one step of ten sends one step,
 * not ten again.
 *
 *   app_set_recipe { tableId, patch: [
 *       { op: "add", after: 5, step: { derive: { amount_excl: "amount / (1 + vat_rate)" } } },
 *       { op: "change", at: 3, step: { filter: { … } } },
 *       { op: "remove", at: 7 },
 *       { op: "move", at: 4, to: 2 },
 *   ] }
 *
 * Steps count from 1, as the digest and the IN VIEW note name them (s1 is the `from` step). The
 * operations apply in order, each on the list the one before left. The result is a plain `steps`
 * list, so everything downstream (the confirmation card that names what the steps break, the
 * step's own check, the save) works on it as on a list the model wrote out.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** At most this many operations in one patch. */
export const MAX_PATCH_OPS = 20;

export type PatchResult = { steps: unknown[] } | { error: string; _fixHint: string };

const HINT = 'A patch is a list of { op: "add", after: N, step } | { op: "change", at: N, step } | { op: "remove", at: N } | { op: "move", at: N, to: M }; steps count from 1 and step 1 is the { from } step.';

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isStep = (v: unknown): v is Obj => isObject(v) && Object.keys(v).length === 1;

const within = (v: unknown, lo: number, hi: number): v is number => whole(v) && v >= lo && v <= hi;
const ONE_STEP = 'step is one step, an object with one key (its kind).';

/** Each operation changes `steps` in place, or answers why it does not fit (`n`: the steps before it). */
const OPS: Record<string, (steps: unknown[], op: Obj, n: number) => string | null> = {
    add(steps, op, n) {
        if (!within(op.after, 1, n)) return `after must be a step from 1 to ${n}.`;
        if (!isStep(op.step)) return ONE_STEP;
        steps.splice(op.after, 0, op.step);
        return null;
    },
    change(steps, op, n) {
        if (!within(op.at, 1, n)) return `at must be a step from 1 to ${n}.`;
        if (!isStep(op.step)) return ONE_STEP;
        steps[op.at - 1] = op.step;
        return null;
    },
    remove(steps, op, n) {
        if (!within(op.at, 2, n)) return `at must be a step from 2 to ${n} (step 1 is where the rows come from).`;
        steps.splice(op.at - 1, 1);
        return null;
    },
    move(steps, op, n) {
        if (!within(op.at, 2, n) || !within(op.to, 2, n)) return `at and to must be steps from 2 to ${n}.`;
        const [moved] = steps.splice(op.at - 1, 1);
        steps.splice(op.to - 1, 0, moved);
        return null;
    },
};

/** Apply one operation to `steps` (a copy); a sentence when it does not fit. */
function applyOp(steps: unknown[], op: Obj, i: number): string | null {
    const run = typeof op.op === 'string' && Object.hasOwn(OPS, op.op) ? OPS[op.op] : null;
    const refused = run ? run(steps, op, steps.length) : 'op is add, change, remove or move.';
    return refused ? `operation ${i + 1}: ${refused}` : null;
}

/** The steps after `patch`, applied in order on a copy of `saved`; or the refusal the model reads. */
export function applyStepPatch(saved: readonly unknown[], patch: unknown): PatchResult {
    if (!Array.isArray(patch) || !patch.length) return { error: 'patch is a list of operations.', _fixHint: HINT };
    if (patch.length > MAX_PATCH_OPS) return { error: `A patch holds at most ${MAX_PATCH_OPS} operations.`, _fixHint: HINT };
    if (!saved.length) return { error: 'This table has no saved steps to patch.', _fixHint: 'Give the whole list as steps, the first { from: "<raw table id>" }.' };
    const steps = [...saved];
    for (const [i, op] of patch.entries()) {
        const refused = isObject(op) ? applyOp(steps, op, i) : `operation ${i + 1} is not an object.`;
        if (refused) return { error: `The patch does not fit the ${saved.length} saved steps: ${refused}`, _fixHint: HINT };
    }
    return { steps };
}

/** The saved steps of the model table `tableId` of `model`, or null. */
function savedStepsOf(model: unknown, tableId: unknown): unknown[] | null {
    if (!isObject(model) || !Array.isArray(model.tables) || typeof tableId !== 'string') return null;
    const t = model.tables.find((x) => isObject(x) && (x.id === tableId || x.key === tableId));
    return isObject(t) && isObject(t.recipe) && Array.isArray(t.recipe.steps) ? t.recipe.steps : null;
}

export type Expanded = { args: unknown } | { refusal: { error: string; _fixHint: string } };

/**
 * app_set_recipe with a `patch`: the same call with the whole `steps` list built from the saved
 * steps, or the refusal the model reads. Any other call, or one that already gives `steps`, comes
 * back unchanged.
 */
export function expandRecipePatch(name: string, args: unknown, draft: { dataModel?: unknown }): Expanded {
    if (name !== 'app_set_recipe' || !isObject(args) || args.patch === undefined || Array.isArray(args.steps)) return { args };
    const saved = savedStepsOf(draft.dataModel, args.tableId);
    if (!saved) return { refusal: { error: 'A patch changes the saved steps of a model table: give tableId of one.', _fixHint: HINT } };
    const out = applyStepPatch(saved, args.patch);
    if ('error' in out) return { refusal: out };
    const rest = Object.fromEntries(Object.entries(args).filter(([k]) => k !== 'patch'));
    return { args: { ...rest, steps: out.steps } };
}
