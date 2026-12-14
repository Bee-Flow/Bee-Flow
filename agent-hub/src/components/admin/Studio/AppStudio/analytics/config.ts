import type { ApiOperations } from '@/api/apiTypes.generated';
import type { TableColumn } from '../inspector/aiFieldMatching';
import type { AppAction } from '../inspector/appDefinition';

export type Preview = ApiOperations['POST /api/studio-apps/{id}/data/analysis']['body'];
export type Analysis = Preview['analysis'];
export type Kind = Analysis['kind'];
export type Mode = Extract<Analysis, { kind: 'optimize' }>['mode'];
export type Task = Exclude<Kind, 'optimize'> | Mode;
export const modes: Mode[] = ['budget', 'assignment', 'route'];
export const kinds: Kind[] = ['forecast', 'predict', 'detect_anomalies', 'optimize'];
export const isAnalysis = (kind: string): kind is Kind => kinds.some((k) => k === kind);
export const taskOf = (a: Analysis): Task => a.kind === 'optimize' ? a.mode : a.kind;
export const fieldName = (f: TableColumn) => f.name || f.key;
export const isNumber = (field: TableColumn) => ['number', 'rollup', 'autonumber', 'computed'].includes(field.type);
const isDate = (field: TableColumn) => ['date', 'datetime'].includes(field.type);
export const isScalar = (field: TableColumn) => !['file', 'attachment', 'attachments', 'multiselect', 'json'].includes(field.type);

const keyOf = (field?: TableColumn) => field?.key || '';

/** Suggest real columns. Leave missing inputs unselected so a bad mapping stays visible. */
export function defaultsFor(task: Task, fields: TableColumn[]): Analysis {
    const numbers = fields.filter(isNumber);
    const labels = fields.filter((f) => ['text', 'select', 'email', 'url'].includes(f.type));
    const labelField = keyOf(labels[0]);
    const valueField = keyOf(numbers[0]);
    const second = keyOf(numbers[1]);
    switch (task) {
        case 'forecast':
            return { kind: task, dateField: keyOf(fields.find(isDate)), valueField, interval: 'month', horizon: 3, method: 'auto', gaps: 'reject', aggregation: 'sum' };
        case 'predict':
            return { kind: task, valueField, features: second ? [second] : [] };
        case 'detect_anomalies':
            return { kind: task, valueField, threshold: 3.5, labelField: labelField || undefined };
        case 'budget':
            return { kind: 'optimize', mode: task, labelField, costField: valueField, valueField: second, capacity: NaN };
        case 'assignment':
            return { kind: 'optimize', mode: task, labelField, resourceField: keyOf(labels[1]), costField: valueField };
        case 'route':
            return { kind: 'optimize', mode: task, labelField, latitudeField: valueField, longitudeField: second, start: '' };
    }
}

type Prediction = Extract<Analysis, { kind: 'predict' }>;
export function setFeatures(a: Prediction, features: string[]): Prediction {
    if (!a.scenario) return { ...a, features };
    const previous = a.scenario;
    const scenario = Object.fromEntries(features.map((key) => [key, Object.hasOwn(previous, key) ? previous[key] : '']));
    return { ...a, features, scenario };
}

/** Only configuration goes into the app definition. Re-read the current viewer's data on each click. */
export function actionOptions(a: Analysis): AppAction {
    if (a.kind === 'optimize' && a.mode === 'budget') {
        return { ...a, capacity: { kind: 'static', value: Number.isFinite(a.capacity) ? a.capacity : null } };
    }
    if (a.kind === 'predict' && a.scenario) return { ...a, scenario: { kind: 'static', value: a.scenario } };
    return { ...a };
}

export function records({ tableId, where }: Pick<Preview, 'tableId' | 'where'>) {
    return { kind: 'records', tableId, ...(where ? { filter: [{ ...where, op: 'eq' }] } : {}) };
}

export function makeStep(request: Preview, resultVar?: string): AppAction {
    return { ...actionOptions(request.analysis), source: records(request), ...(resultVar ? { resultVar } : {}) };
}
