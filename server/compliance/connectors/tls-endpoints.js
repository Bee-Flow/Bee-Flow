// @typecheck strict
/**
 * TLS endpoint probe (credential-less) — certificate expiry, protocol
 * version, the negotiated key exchange group and the public key type of the
 * leaf certificate and of each CA certificate the endpoint serves, for the
 * org's public endpoints (A.8.24 cryptography in transit). Config-state
 * depth: one handshake per endpoint, no content fetched.
 *
 * The handshake offers the same groups as the server's own outbound
 * connections (security/tlsGroups.mts, hybrid post-quantum first), so the
 * group recorded is the best one the endpoint and this server share.
 *
 * Private/internal hostnames are refused (same SSRF stance as safeFetch) —
 * this probe is for PUBLIC endpoints an auditor could reach too.
 */

const tls = require('node:tls');
const { X509Certificate } = require('node:crypto');
const log = require('../../telemetry/log');
const { outboundGroups } = require('../../security/tlsGroups.mts');


let _isPrivateHostname = null;
try { _isPrivateHostname = require('../../utils/ssrfGuard').isPrivateHostname; } catch (err) { if (err?.code !== 'MODULE_NOT_FOUND') throw err; log.debug('optional', err); }

/** The most CA certificates walked; a served chain holds one or two. */
const MAX_CHAIN = 6;

/** OpenSSL's curve names as the NIST names an auditor reads. */
const CURVE_NAMES = /** @type {Record<string, string>} */ ({ prime256v1: 'P-256', secp384r1: 'P-384', secp521r1: 'P-521' });

/** @param {string} name */
function curveName(name) {
    return CURVE_NAMES[name] || name;
}

/**
 * The public key of one certificate: its type, and its curve (EC) or size (RSA).
 * @param {Buffer | undefined} der
 * @returns {{ type: string, curve: string | null, bits: number | null } | null}
 */
function publicKeyOf(der) {
    if (!der) return null;
    try {
        const pub = new X509Certificate(der).publicKey;
        const details = pub.asymmetricKeyDetails || {};
        return {
            type: String(pub.asymmetricKeyType || 'unknown'),
            curve: details.namedCurve ? curveName(details.namedCurve) : null,
            bits: typeof details.modulusLength === 'number' ? details.modulusLength : null,
        };
    } catch {
        return null;
    }
}

/**
 * The public key of the leaf and of every CA certificate after it in the
 * chain the endpoint served (a self-signed leaf has none).
 * @param {import('node:tls').DetailedPeerCertificate | null | undefined} leaf
 */
function chainKeys(leaf) {
    /** @type {Array<{ subject: string | null, type: string, curve: string | null, bits: number | null }>} */
    const caKeys = [];
    const seen = new Set(leaf?.fingerprint256 ? [leaf.fingerprint256] : []);
    let cert = leaf?.issuerCertificate;
    while (cert && caKeys.length < MAX_CHAIN && !seen.has(cert.fingerprint256)) {
        seen.add(cert.fingerprint256);
        const pub = publicKeyOf(cert.raw);
        const name = cert.subject?.CN || cert.subject?.O;
        if (pub) caKeys.push({ subject: name ? String(name) : null, type: pub.type, curve: pub.curve, bits: pub.bits });
        cert = cert.issuerCertificate;
    }
    return { leaf_key: publicKeyOf(leaf?.raw), ca_keys: caKeys };
}

/**
 * The group the handshake settled on: a hybrid name (X25519MLKEM768), a
 * curve (X25519, or P-384 for secp384r1), or null (TLS 1.2 with RSA key
 * exchange, or a runtime that does not say).
 * @param {import('node:tls').TLSSocket} socket
 */
function negotiatedGroup(socket) {
    const info = /** @type {{ name?: string } | null} */ (socket.getEphemeralKeyInfo?.() || null);
    return info && typeof info.name === 'string' && info.name ? curveName(info.name) : null;
}

/**
 * What one finished handshake tells an auditor.
 * @param {import('node:tls').TLSSocket} socket
 */
function describeHandshake(socket) {
    const cert = socket.getPeerCertificate(true);
    const validTo = cert?.valid_to ? new Date(cert.valid_to) : null;
    return {
        reachable: true,
        authorized: socket.authorized,
        protocol: socket.getProtocol(),
        group: negotiatedGroup(socket),
        ...chainKeys(cert),
        issuer: cert?.issuer?.O || cert?.issuer?.CN || null,
        valid_to: validTo ? validTo.toISOString() : null,
        days_remaining: validTo ? Math.floor((validTo.getTime() - Date.now()) / 86400000) : null,
    };
}

/**
 * @param {string} host
 * @param {number} [port]
 * @param {number} [timeoutMs]
 * @param {{ connect?: typeof tls.connect }} [deps] a test hands in its own connect
 */
function probe(host, port = 443, timeoutMs = 8000, deps = {}) {
    const connect = deps.connect || tls.connect;
    const groups = outboundGroups();
    return new Promise((resolve) => {
        // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification -- a probe that only reads the handshake (expiry, group, key types) and sends nothing; an untrusted certificate is a finding to record, not a reason to stop
        const socket = connect({
            host, port, servername: host, timeout: timeoutMs, rejectUnauthorized: false,
            ...(groups.length ? { ecdhCurve: groups.join(':') } : {}),
        }, () => {
            const result = describeHandshake(socket);
            socket.end();
            resolve(result);
        });
        socket.on('error', (e) => resolve({ reachable: false, error: String(e.message || e).slice(0, 200) }));
        socket.on('timeout', () => { socket.destroy(); resolve({ reachable: false, error: 'timeout' }); });
    });
}

module.exports = {
    id: 'tls-endpoints',
    titleKey: 'compliance.connector.tls_endpoints.title',
    descKey: 'compliance.connector.tls_endpoints.desc',
    coveredControls: ['A.8.24'],
    checks: ['ISO27001-A.8.24-tls-endpoints'],
    credential: null,
    settingsHint: 'endpoints: ["beeflow.nl", "app.beeflow.nl"]',

    /** @param {import('./index').CollectArgs} args */
    async collect({ settings }) {
        const endpoints = (Array.isArray(settings?.endpoints) ? settings.endpoints : [])
            .map(e => String(e).replace(/^https?:\/\//, '').replace(/[/:].*$/, '').trim().toLowerCase())
            .filter(Boolean)
            .slice(0, 20);
        const out = [];
        for (const host of endpoints) {
            if (_isPrivateHostname && _isPrivateHostname(host)) {
                out.push({ subject_id: host, payload: { host, skipped: 'private_hostname' } });
                continue;
            }
            const result = await probe(host);
            out.push({ subject_id: host, payload: { host, ...result } });
        }
        return out;
    },

    /** Tests: one handshake against a host and port of the test's choosing (a loopback server). */
    _probe: probe,
};
