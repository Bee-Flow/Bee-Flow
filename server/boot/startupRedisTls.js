// @typecheck strict
/**
 * The certificate policy of the rediss:// connections (utils/redisTlsPolicy.mts, held by db.js)
 * follows the crypto transition window (security/cryptoTransition.mts): once the window's start is
 * known it is handed in, and the connections that came up before boot read it are looked at
 * again. Without REDIS_URL there are no connections and nothing changes.
 */

const log = require('../telemetry/log');

/**
 * @typedef {{ start: () => Promise<unknown>, isFallbackOpen: () => boolean, noteLegacyUse: (kind: 'redis_tls_unverified', detail?: string) => void }} TransitionPort
 * @typedef {{ connectRedisTlsTransition: (port: { isFallbackOpen: () => boolean, noteLegacyUse: (kind: 'redis_tls_unverified', detail?: string) => void }) => unknown }} DbPort
 */

/**
 * @param {{ cryptoTransition?: TransitionPort, db?: DbPort }} [deps] test seam
 * @returns {Promise<void>}
 */
function startRedisTlsPolicy(deps = {}) {
    try {
        const transition = deps.cryptoTransition || /** @type {TransitionPort} */ (require('../security/cryptoTransition.mts'));
        const db = deps.db || /** @type {DbPort} */ (require('../db'));
        // start() is idempotent: the boot phase that starts the window has called it already.
        return Promise.resolve(transition.start())
            .then(() => {
                db.connectRedisTlsTransition({
                    isFallbackOpen: () => transition.isFallbackOpen(),
                    noteLegacyUse: (kind, detail) => transition.noteLegacyUse(kind, detail),
                });
            })
            .catch((err) => log.warn('[Server] Redis TLS policy start failed:', /** @type {Error} */ (err).message));
    } catch (err) {
        log.warn('[Server] Redis TLS policy start failed:', /** @type {Error} */ (err).message);
        return Promise.resolve();
    }
}

module.exports = { startRedisTlsPolicy };
