/** A small, regularised linear model. Fit and score in this request, then discard the model. */
import type { Predict } from './options.mts';
import { cell, MAX_DETAILS, mean, missing, numeric, refuse, rounded, rowLabel, type Row } from './values.mts';

type Sample = { x: number[]; y: number };

/** The diagonal ridge penalty makes this matrix positive definite, including correlated features. */
function solve(matrix: number[][], rhs: number[]): number[] {
    for (let k = 0; k < rhs.length; k++) {
        const pivot = matrix[k][k];
        for (let j = k; j < rhs.length; j++) matrix[k][j] /= pivot;
        rhs[k] /= pivot;
        for (let i = 0; i < rhs.length; i++) {
            if (i === k) continue;
            const factor = matrix[i][k];
            for (let j = k; j < rhs.length; j++) matrix[i][j] -= factor * matrix[k][j];
            rhs[i] -= factor * rhs[k];
        }
    }
    return rhs;
}

function fit(data: Sample[]) {
    const columns = data[0].x.map((_, j) => data.map(({ x }) => x[j]));
    const centers = columns.map(mean);
    const scales = columns.map((col, j) => Math.sqrt(mean(col.map((v) => (v - centers[j]) ** 2))));
    const yMean = mean(data.map((r) => r.y));
    const vectors = columns.map((col, j) => col.map((v) => scales[j] ? (v - centers[j]) / scales[j] : 0));
    const gram = vectors.map((x, i) => vectors.map((y, j) =>
        mean(x.map((v, k) => v * y[k])) + (i === j ? 0.0001 : 0)));
    const cross = vectors.map((x) => mean(x.map((v, i) => v * (data[i].y - yMean))));
    const coefficients = solve(gram, cross).map((w, j) => scales[j] ? w / scales[j] : 0);
    const ranges = columns.map((col) => ({ min: Math.min(...col), max: Math.max(...col) }));
    return {
        ranges, coefficients, yMean,
        estimate: (x: number[]) => x.reduce((acc, v, j) => acc + (v - centers[j]) * coefficients[j], yMean),
    };
}

/** Five interleaved folds after a deterministic sort on inputs, never the answer. Refit preprocessing in each fold. */
function validation(samples: Sample[]) {
    const ordered = [...samples].sort((a, b) => {
        for (let i = 0; i < a.x.length; i++) if (a.x[i] !== b.x[i]) return a.x[i] - b.x[i];
        return 0;
    });
    let deviation = 0;
    let baseline = 0;
    for (let fold = 0; fold < 5; fold++) {
        const model = fit(ordered.filter((_, i) => i % 5 !== fold));
        for (let i = fold; i < ordered.length; i += 5) {
            const { x, y } = ordered[i];
            deviation += Math.abs(model.estimate(x) - y);
            baseline += Math.abs(model.yMean - y);
        }
    }
    return { mae: rounded(deviation / samples.length), baselineMae: rounded(baseline / samples.length) };
}

function collect(rows: Row[], opts: Predict, validateModel: boolean) {
    const known: Sample[] = [];
    const unknown: Array<{ label: string; x: number[] }> = [];
    const vector = (row: Row) => opts.features.map((key) => numeric(cell(row, key)));
    for (const [i, row] of rows.entries()) {
        const y = Object.hasOwn(row, opts.valueField) ? row[opts.valueField] : undefined;
        if (!missing(y)) known.push({ x: vector(row), y: numeric(y) });
        else if (!opts.scenario) unknown.push({ label: rowLabel(row, opts.labelField, i), x: vector(row) });
    }
    if (opts.scenario) unknown.push({ label: '1', x: vector(opts.scenario) });
    if (known.length < Math.max(10, opts.features.length * 3)) {
        refuse('predict_short', 'Use at least ten known outcomes and at least three examples per input field.');
    }
    // The assistant can validate a model before wiring a form, without inventing a scenario.
    if (!unknown.length && !validateModel) refuse('predict_target', 'Add a row with an empty target or enter values for a new prediction.');
    if (unknown.length > MAX_DETAILS) refuse('predict_limit', 'Predict at most 100 missing values at once.');
    return { known, unknown };
}

export function predict(rows: Row[], opts: Predict, validateModel = false) {
    const { known, unknown } = collect(rows, opts, validateModel);
    const model = fit(known);
    if (model.ranges.every(({ min, max }) => min === max)) refuse('predict_constant', 'Choose inputs that vary across the training rows.');
    return {
        kind: opts.kind, method: 'ridge', trainingCount: known.length, ...validation(known),
        features: opts.features.map((field, j) => ({ field, ...model.ranges[j], coefficient: rounded(model.coefficients[j]) })),
        rows: unknown.map(({ label, x }) => ({
            label, value: rounded(model.estimate(x)),
            outsideRange: x.some((v, j) => v < model.ranges[j].min || v > model.ranges[j].max),
        })),
    };
}
