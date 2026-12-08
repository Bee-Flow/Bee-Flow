/**
 * a2uiWidgetCalculator.mts: the template of show_calculator. The model gives a title, inputs (a number field, a
 * slider or a choice, each with its default) and outcomes (a formula over the input keys with a format); the reader
 * changes an input and every outcome follows at once in the browser, without a new turn.
 *
 * The inputs are bound two-way to the data model (`/in/<key>`); each outcome is a Stat whose value is
 * `formatCurrency` / `formatNumber` of the catalogue's `calculate` over those bindings, so the shared expression
 * engine evaluates the formula where the card is drawn. Every formula is checked here first, with the defaults: a
 * formula that does not parse, names a key that is not an input, or gives no number is an input error the model can
 * fix. Same contract as a2uiWidgetData.mts.
 */
import { calculateFormula, formulaProblem, isFormulaName, MAX_FORMULA_CHARS } from '../../shared/a2ui/index.mjs';
import { Widget, WidgetInputError, num, objList, required, readActions, str, type Obj } from './a2uiWidgetKit.mts';

const KINDS = ['number', 'slider', 'choice'];
const FORMATS = ['number', 'currency', 'percent'];
const CURRENCY_CODE = /^[A-Z]{3}$/;
/** A slider with more positions than this moves freely instead of in steps. */
const MAX_SLIDER_STEPS = 1000;
const MAX_DECIMALS = 6;

interface CalcOption { label: string, value: number }

interface CalcInput {
    key: string; label: string; kind: string; value: number;
    min: number | null; max: number | null; step: number | null; unit: string; options: CalcOption[];
}

interface CalcOutput { label: string, formula: string, format: string, currency: string, decimals: number | null, unit: string }

function fail(message: string): never {
    throw new WidgetInputError(message);
}

function readOptions(v: unknown, field: string, value: number): CalcOption[] {
    const options = objList(v, `${field}.options`, 8).map((o, j) => ({
        label: required(str(o.label, 60), `${field}.options[${j}].label`),
        value: num(o.value) ?? fail(`${field}.options[${j}].value must be a number.`),
    }));
    if (options.length < 2) fail(`${field}.options needs at least two entries, each a label and a number.`);
    if (!options.some((o) => o.value === value)) fail(`${field}.value must be the value of one of its options.`);
    return options;
}

function checkSlider(input: CalcInput, field: string): void {
    if (input.max === null) fail(`${field}.max is required for a slider.`);
    const min = input.min ?? 0;
    if (input.max <= min) fail(`${field}.max must be above min.`);
    if (input.value < min || input.value > input.max) fail(`${field}.value must lie between min and max.`);
}

function readInput(x: Obj, field: string, seen: Set<string>): CalcInput {
    const key = str(x.key, 60);
    if (!isFormulaName(key)) fail(`${field}.key must be a short name of letters, digits and _ that starts with a letter; the formulas use it.`);
    if (seen.has(key)) fail(`${field}.key "${key}" is used twice.`);
    seen.add(key);
    const kind = str(x.kind, 20);
    if (!KINDS.includes(kind)) fail(`${field}.kind must be number, slider or choice.`);
    const value = num(x.value) ?? fail(`${field}.value must be a number: the default, from a source or the user's message.`);
    const input: CalcInput = {
        key, kind, value, label: required(str(x.label, 80), `${field}.label`),
        min: num(x.min), max: num(x.max), step: num(x.step), unit: str(x.unit, 20), options: [],
    };
    if (kind === 'slider') checkSlider(input, field);
    if (kind === 'choice') input.options = readOptions(x.options, field, value);
    return input;
}

function readInputs(v: unknown): CalcInput[] {
    const list = objList(v, 'inputs', 8);
    if (list.length === 0) fail('inputs needs at least one entry.');
    const seen = new Set<string>();
    return list.map((x, i) => readInput(x, `inputs[${i}]`, seen));
}

/** What an input holds in the data model: a number, or for a choice the list of one option value a ChoicePicker writes. */
const modelValue = (input: CalcInput): unknown => (input.kind === 'choice' ? [String(input.value)] : input.value);

function readFormula(o: Obj, field: string, keys: string[], defaults: Obj): string {
    const raw = typeof o.formula === 'string' ? o.formula.trim() : '';
    if (raw.length > MAX_FORMULA_CHARS) fail(`${field}.formula is longer than ${MAX_FORMULA_CHARS} characters.`);
    const formula = required(raw, `${field}.formula`);
    const problem = formulaProblem(formula, keys);
    if (problem) fail(`${field}.formula: ${problem}.`);
    if (calculateFormula(formula, defaults) === undefined) {
        fail(`${field}.formula gives no number with the default values (a division by zero, a comparison or text); check it against the defaults.`);
    }
    return formula;
}

function readOutput(o: Obj, field: string, keys: string[], defaults: Obj): CalcOutput {
    const label = required(str(o.label, 80), `${field}.label`);
    const formula = readFormula(o, field, keys, defaults);
    const format = str(o.format, 20) || 'number';
    if (!FORMATS.includes(format)) fail(`${field}.format must be number, currency or percent.`);
    const currency = str(o.currency, 10).toUpperCase();
    if (format === 'currency' && !CURRENCY_CODE.test(currency)) fail(`${field}.currency is required for the currency format: an ISO code such as EUR.`);
    const decimals = num(o.decimals);
    return {
        label, formula, format, currency,
        decimals: decimals === null ? null : Math.min(MAX_DECIMALS, Math.max(0, Math.round(decimals))),
        unit: format === 'percent' ? '%' : str(o.unit, 20),
    };
}

function readOutputs(v: unknown, inputs: CalcInput[]): CalcOutput[] {
    const list = objList(v, 'outputs', 6);
    if (list.length === 0) fail('outputs needs at least one entry.');
    const keys = inputs.map((i) => i.key);
    const defaults = Object.fromEntries(inputs.map((i) => [i.key, modelValue(i)]));
    return list.map((o, i) => readOutput(o, `outputs[${i}]`, keys, defaults));
}

/** The slider's number of positions for its step, when the step divides the range into a sensible count. */
function sliderSteps(min: number, max: number, step: number | null): number | null {
    if (step === null || step <= 0) return null;
    const count = (max - min) / step;
    const whole = Math.round(count);
    return Math.abs(count - whole) < 1e-9 && whole >= 1 && whole <= MAX_SLIDER_STEPS ? whole : null;
}

function inputComponent(w: Widget, input: CalcInput): string {
    const label = input.unit ? `${input.label} (${input.unit})` : input.label;
    const value = { '@path': `/in/${input.key}` };
    if (input.kind === 'slider') {
        const min = input.min ?? 0;
        const max = input.max as number;
        const steps = sliderSteps(min, max, input.step);
        return w.add('Slider', { label, min, max, value, ...(steps ? { steps } : {}) });
    }
    if (input.kind === 'choice') {
        const options = input.options.map((o) => ({ label: o.label, value: String(o.value) }));
        return w.add('ChoicePicker', { label, variant: 'mutuallyExclusive', options, value });
    }
    const bounds = { ...(input.min !== null ? { min: input.min } : {}), ...(input.max !== null ? { max: input.max } : {}) };
    const checks = Object.keys(bounds).length > 0 ? [{ condition: { '@call': 'numeric', args: { value, ...bounds } } }] : null;
    return w.add('TextField', { label, value, variant: 'number', ...(checks ? { '@checks': checks } : {}) });
}

/** An outcome: a Stat that calculates its formula over the bound inputs and formats the number. */
function outcome(w: Widget, output: CalcOutput, values: Obj): string {
    const formula = output.format === 'percent' ? `(${output.formula}) * 100` : output.formula;
    const calc = { '@call': 'calculate', args: { formula, values } };
    const digits = output.decimals !== null ? { decimals: output.decimals } : {};
    const value = output.format === 'currency'
        ? { '@call': 'formatCurrency', args: { value: calc, currency: output.currency, ...digits } }
        : { '@call': 'formatNumber', args: { value: calc, ...digits } };
    return w.add('Stat', { label: output.label, value, ...(output.unit ? { unit: output.unit } : {}) });
}

/** show_calculator: {title, inputs [{key, label, kind, value, min, max, step, unit, options}], outputs [{label, formula, format, currency, decimals, unit}], note} */
export function calculatorWidget(input: Obj): Widget {
    const w = new Widget();
    const title = required(str(input.title), 'title');
    const inputs = readInputs(input.inputs);
    const outputs = readOutputs(input.outputs, inputs);
    w.data.in = Object.fromEntries(inputs.map((i) => [i.key, modelValue(i)]));
    const values = Object.fromEntries(inputs.map((i) => [i.key, { '@path': `/in/${i.key}` }]));
    const note = str(input.note, 400);
    w.finish([
        w.title(title), w.column(inputs.map((i) => inputComponent(w, i))), w.row(outputs.map((o) => outcome(w, o, values))),
        note && w.caption(note), w.buttons(readActions(input.actions), { widget: 'calculator', title, inputs: { '@path': '/in' } }),
    ]);
    return w;
}
