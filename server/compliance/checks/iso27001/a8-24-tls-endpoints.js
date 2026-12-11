// @typecheck strict
/**
 * ISO 27001 A.8.24 — TLS on public endpoints: certificate validity/expiry,
 * protocol version, the key exchange group and the certificate keys, from the
 * tls-endpoints connector snapshots. Complements the architecture-level
 * cryptography check (a8-24-cryptography) with the operating-effectiveness
 * side an auditor can verify from outside.
 *
 * Two warnings look ahead (CNSA 2.0, hybrid post-quantum):
 *   - the handshake settled on a classical group although this server offered
 *     the hybrid ones (X25519MLKEM768, SecP384r1MLKEM1024): traffic recorded
 *     today can be opened once that group falls;
 *   - the leaf or a CA certificate is on P-256: P-384 or RSA-3072 is the floor.
 * A snapshot taken before the connector recorded these says nothing about them,
 * so it is not flagged.
 */

const { readConnectorSnapshots, noSnapshotYet } = require('../lib/connectorSnapshots');
const { isHybridGroup } = require('../../../security/tlsGroups.mts');

const MIN_DAYS_WARN = 30;

/**
 * One probed endpoint as the evidence lists it.
 * @param {Record<string, any>} payload a connector snapshot's payload
 */
function rowOf(payload) {
    return {
        host: payload.host,
        reachable: !!payload.reachable,
        protocol: payload.protocol || null,
        days_remaining: payload.days_remaining ?? null,
        authorized: payload.authorized ?? null,
        // undefined: a snapshot from before the connector recorded it.
        group: payload.group,
        leaf_curve: payload.leaf_key?.curve ?? null,
        ca_curves: Array.isArray(payload.ca_keys) ? payload.ca_keys.map((/** @type {{ curve?: string | null }} */ k) => k?.curve ?? null) : [],
    };
}

/** @typedef {ReturnType<typeof rowOf>} Row */

/**
 * The findings that make the check warn, as sentence parts (none: nothing to warn about).
 * @param {Row[]} rows reachable endpoints
 */
function warningParts(rows) {
    /** @param {Row[]} list @param {(r: Row) => string} [label] */
    const hosts = (list, label = (r) => r.host) => list.map(label).join(', ');
    const expiring = rows.filter(r => r.days_remaining !== null && r.days_remaining >= 0 && r.days_remaining < MIN_DAYS_WARN);
    const oldProtocol = rows.filter(r => r.protocol && !/TLSv1\.[23]/.test(r.protocol));
    const untrusted = rows.filter(r => r.authorized === false);
    const noHybrid = rows.filter(r => r.group !== undefined && !isHybridGroup(r.group));
    const onP256 = rows.filter(r => r.leaf_curve === 'P-256' || r.ca_curves.includes('P-256'));
    const parts = [
        expiring.length && `certificate expiring within ${MIN_DAYS_WARN} days on ${hosts(expiring)}`,
        oldProtocol.length && `legacy protocol on ${hosts(oldProtocol, r => `${r.host} (${r.protocol})`)}`,
        untrusted.length && `untrusted chain on ${hosts(untrusted)}`,
        noHybrid.length && `no hybrid post-quantum key exchange (X25519MLKEM768 or SecP384r1MLKEM1024) on ${hosts(noHybrid, r => `${r.host} (${r.group || 'none'})`)}`,
        onP256.length && `a P-256 certificate in the chain of ${hosts(onP256)}; use P-384 or RSA-3072`,
    ].filter(Boolean);
    return { parts, counts: { expiring_soon: expiring.length, no_hybrid_group: noHybrid.length, p256_certificates: onP256.length } };
}

module.exports = {
    id: 'ISO27001-A.8.24-tls-endpoints',
    regulation: 'ISO27001',
    article: 'A.8.24',
    controls: ['A.8.24'],
    frameworks: [{ regulation: 'NIS2', ref: 'Art. 21(2)(h)' }],
    severity: 'high',
    scope: 'global',
    verification: 'automated',
    titleKey: 'compliance.checks.iso_tls_endpoints.title',
    descriptionKey: 'compliance.checks.iso_tls_endpoints.desc',
    remediationKey: 'compliance.checks.iso_tls_endpoints.fix',
    remediationLink: 'admin/compliance/iso_connectors',

    /**
     * @param {string} orgId
     */
    async evaluate(orgId) {
        const read = await readConnectorSnapshots(orgId, 'tls-endpoints', 'TLS-endpoint connector not enabled — list your public endpoints under Compliance → Evidence connectors.');
        if (read.result) return read.result;
        const { snaps } = read;
        if (!snaps) return noSnapshotYet('tls-endpoints', 'Connector enabled but its snapshots could not be read.', { endpoints: 0 });
        const probed = snaps.filter(s => !s.payload?.skipped);
        if (!probed.length) return noSnapshotYet('tls-endpoints', 'Connector enabled but no endpoints probed yet — add endpoints or run a sweep.', { endpoints: 0 });
        const rows = probed.map(s => rowOf(s.payload));
        const expired = rows.filter(r => r.reachable && r.days_remaining !== null && r.days_remaining < 0);
        const unreachable = rows.filter(r => !r.reachable);
        const warnings = warningParts(rows.filter(r => r.reachable));
        const evidence = { endpoints: rows, expired: expired.length, unreachable: unreachable.length, ...warnings.counts };

        if (expired.length || unreachable.length) {
            const parts = [
                expired.length && `expired certificate on ${expired.map(r => r.host).join(', ')}`,
                unreachable.length && `unreachable: ${unreachable.map(r => r.host).join(', ')}`,
            ].filter(Boolean).join('; ');
            return { status: 'fail', evidence, details: `TLS problems — ${parts}.` };
        }
        if (warnings.parts.length) {
            return { status: 'warn', evidence, details: `TLS attention needed — ${warnings.parts.join('; ')}.` };
        }
        return {
            status: 'pass',
            evidence,
            details: `${rows.length} endpoint(s) serve valid TLS ≥1.2 certificates with ≥${MIN_DAYS_WARN} days validity${rows.every(r => r.group !== undefined) ? ', each with a hybrid post-quantum key exchange' : ''}.`,
        };
    },
};
