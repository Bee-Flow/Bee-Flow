import type { AppAction } from '../inspector/appDefinition';
import { isObject } from '../state/actionSteps';
import { actionOptions, defaultsFor, isAnalysis, type Analysis, type Mode, type Task } from './config';

const optimizationColumns: Record<Mode, string[]> = {
    assignment: ['resourceField', 'costField'],
    route: ['latitudeField', 'longitudeField', 'start'],
    budget: ['valueField', 'costField', 'capacity'],
};
const settings = new Set([
    'valueField', 'labelField', 'dateField', 'horizon', 'interval', 'aggregation', 'method', 'gaps',
    'groupField', 'threshold', 'features', 'scenario', 'mode', ...Object.values(optimizationColumns).flat(),
]);
const modeOf = (step: AppAction): Mode => step.mode === 'route' || step.mode === 'assignment' ? step.mode : 'budget';
const dynamic = (b: unknown) => isObject(b) && (b.kind === 'formula' || b.kind === 'field');

export function inputKey(step: AppAction) {
    if (step.kind === 'predict') return 'scenario';
    if (step.kind === 'optimize' && modeOf(step) === 'budget') return 'capacity';
    return null;
}

function staticValue(binding: unknown): unknown {
    return isObject(binding) && binding.kind === 'static' ? binding.value : undefined;
}

function tableSource(step: AppAction) {
    return isObject(step.source) && step.source.kind === 'records' ? step.source : null;
}

/** Preserve custom row expressions, bound inputs, control flow and the result variable on edits. */
export function replaceOptions(step: AppAction, next: Analysis): AppAction {
    const rest = Object.fromEntries(Object.entries(step).filter(([key]) => !settings.has(key)));
    const input = inputKey(next);
    const bound = input && dynamic(step[input]) ? { [input]: step[input] } : {};
    return { ...rest, ...actionOptions(next), ...bound };
}

export function recordsConfig(step: AppAction) {
    if (!isAnalysis(step.kind)) return null;
    const source = tableSource(step);
    if (!source) return null;
    const task: Task = step.kind === 'optimize' ? modeOf(step) : step.kind;
    const values: Record<string, unknown> = { ...defaultsFor(task, []) };
    for (const [k, v] of Object.entries(step)) {
        if (settings.has(k) && (typeof v === 'string' || typeof v === 'number')) values[k] = v;
    }
    if (Array.isArray(step.features)) values.features = step.features.filter((f): f is string => typeof f === 'string');
    const scenario = staticValue(step.scenario);
    if (isObject(scenario)) values.scenario = scenario;
    const capacity = staticValue(step.capacity);
    if (capacity != null) values.capacity = Number(capacity);
    const input = inputKey(step);
    return { source, task, value: values as Analysis, boundInput: !!input && dynamic(step[input]) };
}

/** For custom arrays the column names are free text, so keep the generic setting controls. */
export function customField(step: AppAction, key: string): boolean {
    if (!isAnalysis(step.kind)) return false;
    if (key === 'source') return !!tableSource(step);
    if (!settings.has(key)) return false;
    if (tableSource(step)) return !(key === inputKey(step) && dynamic(step[key]));
    return step.kind === 'optimize' && !['mode', 'labelField', ...optimizationColumns[modeOf(step)]].includes(key);
}

export function patchField(step: AppAction, key: string, value: unknown): AppAction {
    if (step.kind === 'optimize' && key === 'mode') {
        const mode = modeOf({ ...step, mode: value });
        const next = Object.fromEntries(Object.entries(step).filter(([k]) => !settings.has(k) || k === 'labelField' || optimizationColumns[mode].includes(k)));
        return { ...next, kind: 'optimize', mode };
    }
    return { ...step, [key]: value };
}
