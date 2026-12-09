/**
 * The samples of failures one mail file import keeps (columns of studio_app_mail_file_imports,
 * JSON): of the derive rules (derive_error_sample) the row of the file (from 1), the rule, the field
 * it left empty, and why; of the row filter (filter_error_sample) the row of the file and why.
 * Whatever comes in is bounded and cut before it is stored or shown.
 */

/** One failure of a derive rule as the log keeps it. */
export type DeriveFailureSample = { row: number; rule: string; field: string | null; reason: string };
/** One row the row filter failed on, as the log keeps it. */
export type FilterFailureSample = { row: number; reason: string };

/** The failures one entry keeps, at most (the writer keeps no more than STUDIO_DERIVE_FAILURE_SAMPLE). */
const SAMPLE_MAX = 100;
const SAMPLE_TEXT_MAX = 200;

const whole = (v: unknown): number => Math.max(0, Math.floor(Number(v)) || 0);

/** A failure sample in the shape the log keeps, whatever came in: bounded, texts cut, nothing else. */
export function cleanSample(v: unknown): DeriveFailureSample[] {
    if (!Array.isArray(v)) return [];
    return v.slice(0, SAMPLE_MAX).filter((f) => f && typeof f === 'object').map((f) => {
        const o = f as Record<string, unknown>;
        return {
            row: whole(o.row), rule: String(o.rule ?? '').slice(0, SAMPLE_TEXT_MAX),
            field: typeof o.field === 'string' ? o.field.slice(0, SAMPLE_TEXT_MAX) : null, reason: String(o.reason ?? '').slice(0, SAMPLE_TEXT_MAX),
        };
    });
}

/** The failure sample as the column holds it (JSON), or null when there is none. */
export function sampleParam(failures: unknown): string | null {
    const sample = cleanSample(failures);
    return sample.length ? JSON.stringify(sample) : null;
}

/** The failure sample read back from the column. */
export function sampleOf(v: unknown): DeriveFailureSample[] {
    if (typeof v !== 'string' || !v) return [];
    try { return cleanSample(JSON.parse(v)); } catch { return []; }
}

/** A filter failure sample in the shape the log keeps: bounded, texts cut, nothing else. */
export function cleanFilterSample(v: unknown): FilterFailureSample[] {
    return cleanSample(v).map((f) => ({ row: f.row, reason: f.reason }));
}

/** The filter failure sample as its column holds it (JSON), or null when there is none. */
export function filterSampleParam(failures: unknown): string | null {
    const sample = cleanFilterSample(failures);
    return sample.length ? JSON.stringify(sample) : null;
}

/** The filter failure sample read back from its column. */
export function filterSampleOf(v: unknown): FilterFailureSample[] {
    return sampleOf(v).map((f) => ({ row: f.row, reason: f.reason }));
}
