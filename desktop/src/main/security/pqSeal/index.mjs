// @typecheck strict
/**
 * Transport seal v1, one entry for the server, the browser and the phone:
 *
 *   seal.mjs     the seal itself: key pairs, sealing and opening a request and its answer
 *   client.mjs   the client side of an exchange (key cache, one retry on a rotated key)
 *   routes.mjs   the routes that are sealed, by route id
 *   codec.mjs    base64url and UTF-8
 *
 * server/shared/pqSeal is the source; agent-hub/src/shared/pqSeal and
 * mobile/src/core/crypto/pqSeal/vendor are generated copies (npm run gen:shared). vectors.json holds
 * exchanges with fixed randomness that all three reproduce byte for byte.
 */

export {
    PQ_SEAL_ALG, PQ_SEAL_LENGTHS, PQ_SEAL_VERSION, PqSealError,
    generateKeyPair, hasSealMarker, isKid, isSealedRequest, isSealedResponse, kidOf,
    openRequest, openResponse, sealRequest, sealResponse,
} from './seal.mjs';
export { KEY_TTL_MS, PqSealClientError, createSealedClient, readKeyAnswer } from './client.mjs';
export { PQ_SEAL_ROUTES, PQ_SEAL_ROUTE_IDS, ROUTE_ID_SHAPE, isPqSealRouteId, isRouteIdShape } from './routes.mjs';
export { b64uDecode, b64uEncode, fromUtf8, hex, utf8 } from './codec.mjs';
