/** All six calculations are local and stateless. The preview and the action share the same contract. */
import { z } from 'zod';

const field = z.string().trim().min(1).max(120);
const label = { labelField: field.optional() };
const forecast = z.strictObject({
    kind: z.literal('forecast'),
    dateField: field, valueField: field,
    interval: z.enum(['day', 'week', 'month']).default('month'),
    aggregation: z.enum(['sum', 'mean']).default('sum'),
    gaps: z.enum(['reject', 'zero']).default('reject'),
    method: z.enum(['auto', 'level', 'trend', 'seasonal']).default('auto'),
    horizon: z.number().int().min(1).max(36).default(3),
});
const predict = z.strictObject({
    kind: z.literal('predict'),
    valueField: field, features: z.array(field).min(1).max(8), ...label,
    scenario: z.record(field, z.union([z.number(), z.string().max(64)])).optional(),
});
const detect = z.strictObject({
    kind: z.literal('detect_anomalies'),
    valueField: field, ...label, groupField: field.optional(),
    threshold: z.number().min(1).max(10).default(3.5),
});
const optimization = { kind: z.literal('optimize'), labelField: field };
const budget = z.strictObject({
    ...optimization, mode: z.literal('budget'),
    costField: field, valueField: field, capacity: z.number().min(0).max(1e9),
});
const assignment = z.strictObject({
    ...optimization, mode: z.literal('assignment'),
    resourceField: field, costField: field,
});
const route = z.strictObject({
    ...optimization, mode: z.literal('route'),
    latitudeField: field, longitudeField: field, start: z.string().trim().min(1).max(120),
});

export const analysisSchema = z.union([forecast, predict, detect, budget, assignment, route]);
export type Forecast = z.infer<typeof forecast>;
export type Predict = z.infer<typeof predict>;
export type Detect = z.infer<typeof detect>;
export type Budget = z.infer<typeof budget>;
export type Assignment = z.infer<typeof assignment>;
export type Route = z.infer<typeof route>;
export type Options = z.infer<typeof analysisSchema>;

/** Only explicitly mapped fields are projected. A feature must not leak the response into its own fit. */
export function columns(options: Options): string[] {
    const names = Object.entries(options).filter(([key]) => key.endsWith('Field')).map(([, value]) => String(value));
    if (options.kind === 'predict') names.push(...options.features);
    return [...new Set(names)];
}
