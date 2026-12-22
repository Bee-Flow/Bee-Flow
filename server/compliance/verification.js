// @typecheck strict

const registry = require('./registry');

/** @param {{ check_id: string, regulation?: string, evidence?: { mode?: unknown, satisfied_by?: unknown, source_run_at?: unknown } | null }} row */
function verificationOf(row) {
    if (row.regulation !== 'CUSTOM') {
        const definition = registry.get(row.check_id);
        return definition ? definition.verification || 'automated' : null;
    }
    const evidence = row.evidence;
    if (evidence?.mode === 'attestation') return 'attestation';
    if (evidence?.mode !== 'mapped' || typeof evidence.satisfied_by !== 'string' || !evidence.source_run_at) return null;
    const source = registry.get(evidence.satisfied_by);
    return source ? source.verification || 'automated' : null;
}

// Split the latest results by how each check is verified (see registry.js) so
// the UI can say "N verified automatically · M self-attested" instead of
// presenting attested declarations as verified facts.
/** @param {(Parameters<typeof verificationOf>[0] & {status: string})[]} results */
function computeVerificationSummary(results) {
    /** @type {Record<string, { total: number; pass: number; }>} */
    const summary = {
        automated: { total: 0, pass: 0 },
        attestation: { total: 0, pass: 0 },
        hybrid: { total: 0, pass: 0 },
    };
    for (const r of results) {
        if (r.status === 'not_applicable' || r.status === 'na') continue;
        const v = verificationOf(r);
        if (!v || !Object.hasOwn(summary, v)) continue;
        summary[v].total++;
        if (r.status === 'pass') summary[v].pass++;
    }
    return summary;
}

module.exports = { verificationOf, computeVerificationSummary };
