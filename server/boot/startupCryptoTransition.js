// @typecheck strict
/**
 * The boot phase of the crypto transition window (security/cryptoTransition.mts). One phase of
 * boot/startupTasks.js runStartupTasks().
 */

const log = require('../telemetry/log');

/**
 * The crypto transition window (security/cryptoTransition.mts): records when it started on this
 * installation (once), then keeps its counters and its notices to the administrators going.
 * Started here and not when the module is required: the fallbacks that ask it whether the window
 * is open are loaded by scripts and tests too.
 * @param {{ cryptoTransition?: { start: (options: { notices: import('../security/cryptoTransition.mts').NoticePort }) => unknown }, notices?: import('../security/cryptoTransition.mts').NoticePort }} [deps] test seam
 */
function startCryptoTransition(deps = {}) {
    try {
        // The notifier is handed in: security/ is platform and does not reach up into compliance/.
        (deps.cryptoTransition || require('../security/cryptoTransition.mts')).start({ notices: deps.notices || require('../compliance/adminNotices') });
    } catch (err) {
        log.warn('[Server] Crypto transition start failed:', /** @type {Error} */ (err).message);
    }
}

module.exports = { startCryptoTransition };
