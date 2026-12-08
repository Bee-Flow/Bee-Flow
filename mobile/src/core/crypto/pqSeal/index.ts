/**
 * The transport seal: a request to a sealed route goes out sealed to the
 * server's public key, and its answer comes back sealed.
 *
 * `vendor/` holds the seal VERBATIM: server/shared/pqSeal is the source, and
 * the browser runs a second copy. The files are written by
 * scripts/gen-shared-mirror.mjs (`npm run gen:shared` from the repo root) and
 * held to the source by `npm run lint:shared-mirror`. Never edit the .mjs files
 * here. vendor/vectors.json holds exchanges with fixed randomness that the
 * server, the browser and the phone all reproduce byte for byte
 * (core/api/pqSeal.vectors.test.ts).
 *
 * This facade adds the types (vendor/index.d.mts). The phone's side of an
 * exchange, on its own network stack, is core/api/pqSeal.ts.
 */

export {
    KEY_TTL_MS,
    PQ_SEAL_ALG,
    PQ_SEAL_ROUTES,
    PQ_SEAL_ROUTE_IDS,
    PqSealClientError,
    PqSealError,
    b64uEncode,
    createSealedClient,
    generateKeyPair,
    isPqSealRouteId,
    isSealedRequest,
    isSealedResponse,
    openRequest,
    sealResponse,
} from './vendor/index.mjs';
export type {
    Exchange,
    PqSealRouteId,
    RandomBytes,
    SealedClient,
    SealedClientDeps,
    SealedExchange,
} from './vendor/index.mjs';
