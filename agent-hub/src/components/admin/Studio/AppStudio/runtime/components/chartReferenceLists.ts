import type { ReferenceBandSpec, ReferenceLineSpec } from './AppChart.types';

// Mirrors LIMITS.MAX_CHART_REFERENCES in server/appStudio/componentSpecs.js.
const MAX_REFERENCES = 8;

// ── reference lines and bands ────────────────────────────────────────

/** Keep only entries the chart can actually draw. Exported for tests. */
export function usableReferenceLines(list: (ReferenceLineSpec | null)[]) {
    return (Array.isArray(list) ? list : [])
        .filter((r): r is ReferenceLineSpec => !!r && Number.isFinite(Number(r.value)))
        .slice(0, MAX_REFERENCES);
}

/**
 * Bands need two finite bounds and a non-zero height. `from` and `to` are
 * normalised so an author who typed the healthy range backwards ("120 to 90")
 * still gets the band they meant rather than nothing. Exported for tests.
 */
export function usableReferenceBands(list: (ReferenceBandSpec | null)[]) {
    const out: ReferenceBandSpec[] = [];
    for (const b of Array.isArray(list) ? list : []) {
        if (!b) continue;
        const from = Number(b.from);
        const to = Number(b.to);
        if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) continue;
        out.push({ ...b, from: Math.min(from, to), to: Math.max(from, to) });
        if (out.length >= MAX_REFERENCES) break;
    }
    return out;
}
