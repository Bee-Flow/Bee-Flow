// @typecheck strict
// The one outward edge of updateUser (users.js) to the escrowed content key (auth/escrowDekMove.mts), behind a port.
// boot/lateBoundPorts.js installs the real function; users.js only calls it. It must not require the escrow itself:
// that requires the user store back, and every module that did would join that import cycle (scripts/scc-ratchet.mjs).

const log = require('../../telemetry/log');

/** @typedef {{ id: string, organizationId?: string | null, groups?: unknown, orgWrappedDEK?: unknown }} UserShape */
/** @typedef {(existing: UserShape, next: { organizationId?: string | null, groups?: unknown }) => Promise<string | undefined>} RewrapForMove */

let warned = false;
/** @type {RewrapForMove} */
let rewrap = async () => {
    // Not silent: a move without it leaves the escrowed key under the old organisation, unreadable for keyless readers.
    if (!warned) { warned = true; log.warn('[escrowMove] not installed: require boot/lateBoundPorts in this entry point; an escrowed key is not moved with its member'); }
    return undefined;
};

/** @param {RewrapForMove} fn */
function setRewrapForMove(fn) { rewrap = fn; }

/** @type {RewrapForMove} */
const rewrapForMove = (existing, next) => rewrap(existing, next);

module.exports = { setRewrapForMove, rewrapForMove };
