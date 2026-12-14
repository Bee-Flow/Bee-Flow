import { assign } from './assignment.mts';
import { budget } from './budget.mts';
import { forecast } from './forecast.mts';
import { detect } from './outliers.mts';
import { predict } from './predict.mts';
import { route } from './route.mts';
import { analysisSchema, type Options } from './options.mts';
import { refuse, requireRows, type Row } from './values.mts';

export function parseOptions(input: unknown): Options {
    const parsed = analysisSchema.safeParse(input);
    if (!parsed.success) refuse('analysis_options', 'Check the required fields, limits and settings for this analysis.');
    const opts = parsed.data;
    if (opts.kind === 'predict') {
        const keys = new Set(opts.features);
        if (keys.has(opts.valueField) || keys.size !== opts.features.length) {
            refuse('predict_features', 'Choose distinct inputs and leave the prediction target out of them.');
        }
        if (opts.scenario && (Object.keys(opts.scenario).length !== keys.size || !opts.features.every((k) => Object.hasOwn(opts.scenario!, k)))) {
            refuse('predict_scenario', 'Enter one value for each selected input.');
        }
    }
    return opts;
}

function compute(rows: Row[], opts: Options, validateModel: boolean) {
    switch (opts.kind) {
        case 'forecast': return forecast(rows, opts);
        case 'predict': return predict(rows, opts, validateModel);
        case 'detect_anomalies': return detect(rows, opts);
        case 'optimize':
            if (opts.mode === 'budget') return budget(rows, opts);
            if (opts.mode === 'assignment') return assign(rows, opts);
            return route(rows, opts);
    }
}

export function analyze(rows: unknown, opts: Options, { validateModel = false } = {}) {
    requireRows(rows);
    return { inputCount: rows.length, ...compute(rows, opts, validateModel) };
}
