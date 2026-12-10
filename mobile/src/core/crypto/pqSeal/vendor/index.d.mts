/**
 * Types for the vendored transport seal (index.mjs beside this file).
 *
 * The .mjs files and vectors.json in this folder are byte-for-byte copies of
 * server/shared/pqSeal, written by scripts/gen-shared-mirror.mjs (an entry in
 * scripts/shared-mirror.manifest.json) and checked by npm run lint:shared-mirror.
 * This declaration and vectorCheck.d.mts are the only files here that are ours:
 * they describe, they do not change, what those modules export.
 */

export type RandomBytes = (length: number) => Uint8Array;

export interface PqSealKeyPair {
    kid: string;
    publicKey: Uint8Array;
    secretKey: Uint8Array;
}

/** A request on the wire: base64url fields, `ct` ends in the tag. */
export interface SealedRequest {
    pq: 'v1';
    kid: string;
    enc: string;
    iv: string;
    ct: string;
}

/** An answer on the wire. */
export interface SealedResponse {
    pq: 'v1';
    iv: string;
    ct: string;
}

export type PqSealErrorCode = 'bad_format' | 'bad_key' | 'bad_route' | 'auth_failed';

export class PqSealError extends Error {
    constructor(code: PqSealErrorCode, message: string);
    code: PqSealErrorCode;
}

export const PQ_SEAL_VERSION: 'v1';
export const PQ_SEAL_ALG: 'QSF-ML-KEM-1024-P-384';
export const PQ_SEAL_LENGTHS: Readonly<{
    seed: number;
    publicKey: number;
    secretKey: number;
    kemCiphertext: number;
    kemRandom: number;
    iv: number;
    tag: number;
    aesKey: number;
}>;

export function hasSealMarker(value: unknown): value is Record<string, unknown>;
export function isSealedRequest(value: unknown): value is SealedRequest;
export function isSealedResponse(value: unknown): value is SealedResponse;
export function isKid(text: unknown): text is string;
export function kidOf(publicKey: Uint8Array): string;
export function generateKeyPair(options?: { seed?: Uint8Array; randomBytes?: RandomBytes }): PqSealKeyPair;
export function sealRequest(input: {
    routeId: string;
    kid: string;
    publicKey: Uint8Array;
    body: unknown;
    now?: number;
    randomBytes?: RandomBytes;
}): { wire: SealedRequest; resKey: Uint8Array };
export function openRequest(input: { routeId: string; secretKey: Uint8Array; wire: unknown }): {
    kid: string;
    ts: number;
    body: unknown;
    resKey: Uint8Array;
};
export function sealResponse(input: {
    routeId: string;
    kid: string;
    resKey: Uint8Array;
    status: number;
    body: unknown;
    randomBytes?: RandomBytes;
}): SealedResponse;
export function openResponse(input: { routeId: string; kid: string; resKey: Uint8Array; wire: unknown }): {
    status: number;
    body: unknown;
};

/** One HTTP answer: its status and its parsed JSON body (null when there is none). */
export interface Exchange {
    status: number;
    body: unknown;
}

/** `sealed`: did the request go out sealed (false: a server without the seal). */
export interface SealedExchange extends Exchange {
    sealed: boolean;
}

export interface SealedClientDeps<Context = unknown> {
    send: (method: string, url: string, body: unknown, context?: Context) => Promise<Exchange>;
    fetchKey: () => Promise<Exchange>;
    randomBytes?: RandomBytes;
    now?: () => number;
}

export interface SealedClient<Context = unknown> {
    sealedRequest(routeId: string, method: string, url: string, body: unknown, context?: Context): Promise<SealedExchange>;
    forgetKey(): void;
}

export const KEY_TTL_MS: number;

export type PqSealClientErrorCode = 'key_unavailable' | 'bad_key' | 'unsealed_response';

export class PqSealClientError extends Error {
    constructor(code: PqSealClientErrorCode, message: string);
    code: PqSealClientErrorCode;
}

export function readKeyAnswer(body: unknown): { kid: string; publicKey: Uint8Array };
export function createSealedClient<Context = unknown>(deps: SealedClientDeps<Context>): SealedClient<Context>;

export interface PqSealRoute {
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
}

export type PqSealRouteId =
    | 'auth.admin-login'
    | 'auth.signup'
    | 'auth.setup'
    | 'auth.change-password'
    | 'auth.reset-password'
    | 'auth.password-signin'
    | 'auth.sso-encryption-setup'
    | 'auth.sso-encryption-unlock'
    | 'auth.sso-change-pin'
    | 'auth.sso-recovery'
    | 'auth.mfa-verify-login'
    | 'auth.mfa-security-key-verify-login'
    | 'auth.mfa-setup'
    | 'auth.mfa-enable'
    | 'auth.mfa-recovery-codes'
    | 'auth.security-key-register'
    | 'auth.user-create'
    | 'auth.user-update'
    | 'auth.save-app-password'
    | 'opaque.register.start'
    | 'opaque.register.finish'
    | 'opaque.login.start'
    | 'opaque.login.finish'
    | 'opaque.pin.register.start'
    | 'opaque.pin.register.finish'
    | 'opaque.pin.login.start'
    | 'opaque.pin.login.finish';

export const PQ_SEAL_ROUTES: Readonly<Record<PqSealRouteId, PqSealRoute>>;
export const PQ_SEAL_ROUTE_IDS: PqSealRouteId[];
export const ROUTE_ID_SHAPE: RegExp;
export function isPqSealRouteId(id: unknown): id is PqSealRouteId;
export function isRouteIdShape(value: unknown): boolean;

export function b64uEncode(bytes: Uint8Array): string;
export function b64uDecode(text: unknown): Uint8Array | null;
export function utf8(text: string): Uint8Array;
export function fromUtf8(bytes: Uint8Array): string;
export function hex(bytes: Uint8Array): string;
