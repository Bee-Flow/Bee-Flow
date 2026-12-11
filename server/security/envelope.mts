/**
 * The envelope format with a key id: one way to write an encrypted value, for text columns and for files.
 *
 *   text    e2.<kid>.<b64u(iv12)>.<b64u(ciphertext || tag16)>
 *   bytes   "BFE2" | kidLen (1 byte) | kid (UTF-8) | iv (12) | ciphertext | tag (16)
 *
 * AES-256-GCM, a random 12-byte IV per value, a 16-byte tag that is asked for and checked on both sides. The `kid`
 * names the key the value was sealed under, so a reader picks the key from the value itself: a key rotation or a
 * change of encryption tier leaves every stored value readable for as long as its key exists.
 *
 * WHAT A VALUE IS BOUND TO. The additional data is
 *
 *   UTF8("bf-env-v2|" + purpose + "|" + kid + "|" + bindings.join("|"))
 *
 * `purpose` is a stable dotted name of the field (`message.content`, `scope.escrow`); `bindings` are the ordered
 * identifiers that pin the value to its place (organisation, table, row id, field). A value copied to another row,
 * another field or under another key id does not open. The caller defines both, and changing either for stored data
 * is a breaking change. A `|` or `\` inside a binding is written `\|` or `\\`, so two different lists never give the
 * same additional data; a binding without those characters is written as it is.
 *
 * KEY IDS. `[A-Za-z0-9_:-]{1,80}`, never a dot. A scope key is `<scopeType>:<scopeId>:<version>` (./scopeKeys.mts:
 * `u` a user's own key, `ud` user data, `p` project, `a` Studio app, `o` organisation content); a key the server
 * holds by role starts with `sys:`. A helper whose older values carry no key id knows the id they imply.
 *
 * OLDER FORMATS NEXT TO THIS ONE. Every helper keeps reading the format it wrote before, inside that helper; this
 * module never guesses at them. A reader branches on the value, not on a setting:
 *
 *   const text = await readEither({
 *       value, purpose: 'message.content', bindings: [orgId, 'conversation_messages', rowId, 'content'],
 *       resolveKey: (kid) => scopeKeys.resolveKid(kid, { session }),
 *       legacy: (stored) => openTheOldFormat(stored, oldKey),       // the helper's own reader, unchanged
 *       onLegacy: (purpose) => noteLegacyUse('legacy_envelope_read', purpose),
 *   });
 *
 * New writes call `seal`. A value in an older format is rewritten when its row is written again, and in bulk by the
 * conversion jobs; until then it stays readable through `legacy`. `isV2` is structural (prefix, four parts, a valid
 * key id, a 12-byte IV, room for the tag), so stored text in another format is not taken for an envelope.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export type EnvelopeErrorCode = 'bad_format' | 'unknown_kid' | 'auth_failed' | 'short_tag';

/** Why a value did not open. `kid` is set once the value could be parsed. */
export class EnvelopeError extends Error {
    code: EnvelopeErrorCode;
    kid: string | null;
    constructor(code: EnvelopeErrorCode, message: string, kid: string | null = null) {
        super(message);
        this.name = 'EnvelopeError';
        this.code = code;
        this.kid = kid;
    }
}

export type Binding = string | number;
export type KeyResolver = (kid: string) => Promise<Buffer | null> | Buffer | null;
export type SyncKeyResolver = (kid: string) => Buffer | null;

export const STRING_PREFIX = 'e2';
export const BYTES_MAGIC: Buffer = Buffer.from('BFE2', 'ascii');
export const KEY_LENGTH = 32;
export const IV_LENGTH = 12;
export const TAG_LENGTH = 16;

const KID = /^[A-Za-z0-9_:-]{1,80}$/;
const PURPOSE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const B64U = /^[A-Za-z0-9_-]+$/;
/** The 12-byte IV in base64url: always 16 characters. */
const IV_TEXT_LENGTH = 16;
/** The shortest ciphertext part in base64url: the 16-byte tag of an empty plaintext. */
const TAG_TEXT_LENGTH = 22;

/** Is this a usable key id? */
export function isKid(kid: unknown): kid is string {
    return typeof kid === 'string' && KID.test(kid);
}

const escapeBinding = (b: Binding): string => String(b).replace(/[\\|]/g, (c) => `\\${c}`);

/** The additional data a value is sealed with: purpose, key id and place. */
export function aadOf(purpose: string, kid: string, bindings: readonly Binding[]): Buffer {
    if (typeof purpose !== 'string' || !PURPOSE.test(purpose)) throw new TypeError('envelope: purpose must be a dotted name');
    if (!isKid(kid)) throw new TypeError('envelope: kid must match [A-Za-z0-9_:-]{1,80}');
    if (!Array.isArray(bindings)) throw new TypeError('envelope: bindings must be an array');
    for (const b of bindings) {
        // A missing identifier would bind the value to less than the caller meant, without a sign of it.
        if (typeof b !== 'string' && !(typeof b === 'number' && Number.isFinite(b))) throw new TypeError('envelope: every binding is a string or a number');
    }
    return Buffer.from(`bf-env-v2|${purpose}|${kid}|${bindings.map(escapeBinding).join('|')}`, 'utf8');
}

function assertKey(key: unknown): asserts key is Buffer {
    if (!Buffer.isBuffer(key) || key.length !== KEY_LENGTH) throw new TypeError('envelope: key must be a 32-byte Buffer');
}

export interface SealInput {
    key: Buffer;
    kid: string;
    purpose: string;
    bindings: readonly Binding[];
    plaintext: string | Buffer;
    /** The form to write. Default: text for a string, bytes for a Buffer. `'string'` with a Buffer stores bytes (a key) in a text column. */
    as?: 'string' | 'bytes';
}

/** Seal a value. A string gives the text form, a Buffer the bytes form, unless `as` says otherwise. */
export function seal(input: SealInput & { plaintext: string; as?: 'string' }): string;
export function seal(input: SealInput & { as: 'string' }): string;
export function seal(input: SealInput & { plaintext: Buffer; as?: 'bytes' }): Buffer;
export function seal(input: SealInput & { as: 'bytes' }): Buffer;
export function seal(input: SealInput): string | Buffer;
export function seal({ key, kid, purpose, bindings, plaintext, as }: SealInput): string | Buffer {
    assertKey(key);
    const aad = aadOf(purpose, kid, bindings);
    const isText = typeof plaintext === 'string';
    if (!isText && !Buffer.isBuffer(plaintext)) throw new TypeError('envelope: plaintext must be a string or a Buffer');
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LENGTH });
    cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(isText ? Buffer.from(plaintext, 'utf8') : plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    if ((as ?? (isText ? 'string' : 'bytes')) === 'string') {
        return `${STRING_PREFIX}.${kid}.${iv.toString('base64url')}.${Buffer.concat([body, tag]).toString('base64url')}`;
    }
    const kidBytes = Buffer.from(kid, 'utf8');
    return Buffer.concat([BYTES_MAGIC, Buffer.from([kidBytes.length]), kidBytes, iv, body, tag]);
}

interface Parsed { kid: string; iv: Buffer; body: Buffer; tag: Buffer; form: 'string' | 'bytes' }

function parseString(value: string): Parsed {
    const parts = value.split('.');
    if (parts.length !== 4 || parts[0] !== STRING_PREFIX) throw new EnvelopeError('bad_format', 'not an envelope');
    const [, kid, ivText, sealedText] = parts as [string, string, string, string];
    if (!isKid(kid)) throw new EnvelopeError('bad_format', 'the envelope names no valid key id');
    if (ivText.length !== IV_TEXT_LENGTH || !B64U.test(ivText) || !B64U.test(sealedText)) throw new EnvelopeError('bad_format', 'the envelope is not well formed', kid);
    const iv = Buffer.from(ivText, 'base64url');
    const sealed = Buffer.from(sealedText, 'base64url');
    if (iv.length !== IV_LENGTH) throw new EnvelopeError('bad_format', 'the envelope is not well formed', kid);
    if (sealed.length < TAG_LENGTH) throw new EnvelopeError('short_tag', 'the envelope ends before its tag', kid);
    return { kid, iv, body: sealed.subarray(0, sealed.length - TAG_LENGTH), tag: sealed.subarray(sealed.length - TAG_LENGTH), form: 'string' };
}

function parseBytes(value: Buffer): Parsed {
    const head = BYTES_MAGIC.length + 1;
    if (value.length < head || !value.subarray(0, BYTES_MAGIC.length).equals(BYTES_MAGIC)) throw new EnvelopeError('bad_format', 'not an envelope');
    const kidLength = value[BYTES_MAGIC.length] as number;
    if (kidLength < 1 || kidLength > 80 || value.length < head + kidLength) throw new EnvelopeError('bad_format', 'the envelope names no valid key id');
    const kid = value.subarray(head, head + kidLength).toString('utf8');
    if (!isKid(kid)) throw new EnvelopeError('bad_format', 'the envelope names no valid key id');
    const rest = value.subarray(head + kidLength);
    if (rest.length < IV_LENGTH + TAG_LENGTH) throw new EnvelopeError('short_tag', 'the envelope ends before its tag', kid);
    return {
        kid, iv: rest.subarray(0, IV_LENGTH), body: rest.subarray(IV_LENGTH, rest.length - TAG_LENGTH),
        tag: rest.subarray(rest.length - TAG_LENGTH), form: 'bytes',
    };
}

function parse(value: unknown): Parsed {
    if (typeof value === 'string') return parseString(value);
    if (Buffer.isBuffer(value)) return parseBytes(value);
    throw new EnvelopeError('bad_format', 'not an envelope');
}

/** Is this value an envelope of this format? Structural, and never throws. */
export function isV2(value: unknown): boolean {
    if (typeof value === 'string') {
        if (!value.startsWith(`${STRING_PREFIX}.`)) return false;
        const parts = value.split('.');
        return parts.length === 4 && isKid(parts[1])
            && (parts[2] as string).length === IV_TEXT_LENGTH && B64U.test(parts[2] as string)
            && (parts[3] as string).length >= TAG_TEXT_LENGTH && B64U.test(parts[3] as string);
    }
    if (!Buffer.isBuffer(value)) return false;
    try {
        parseBytes(value);
        return true;
    } catch {
        return false;
    }
}

/** The key id an envelope names. Throws `bad_format` for anything else. */
export function kidOf(value: unknown): string {
    return parse(value).kid;
}

export interface OpenInput {
    purpose: string;
    bindings: readonly Binding[];
    value: string | Buffer;
    /** What to return. Default: a string for the text form, a Buffer for the bytes form. */
    output?: 'utf8' | 'buffer';
}

function decrypt(parsed: Parsed, key: Buffer | null, { purpose, bindings, output }: OpenInput): string | Buffer {
    if (key === null || key === undefined) throw new EnvelopeError('unknown_kid', 'no key for this key id', parsed.kid);
    assertKey(key);
    const aad = aadOf(purpose, parsed.kid, bindings);
    if (parsed.tag.length !== TAG_LENGTH) throw new EnvelopeError('short_tag', 'the envelope ends before its tag', parsed.kid);
    let plain: Buffer;
    try {
        const decipher = createDecipheriv('aes-256-gcm', key, parsed.iv, { authTagLength: TAG_LENGTH });
        decipher.setAAD(aad);
        decipher.setAuthTag(parsed.tag);
        plain = Buffer.concat([decipher.update(parsed.body), decipher.final()]);
    } catch {
        throw new EnvelopeError('auth_failed', 'the envelope does not open: another key, another place, or a changed value', parsed.kid);
    }
    return (output ?? (parsed.form === 'string' ? 'utf8' : 'buffer')) === 'utf8' ? plain.toString('utf8') : plain;
}

/**
 * Open a value. `resolveKey` answers the key for the key id the value names, or null when there is none.
 * Throws EnvelopeError: `bad_format`, `short_tag`, `unknown_kid` or `auth_failed`.
 */
export function open(input: OpenInput & { resolveKey: KeyResolver; output: 'utf8' }): Promise<string>;
export function open(input: OpenInput & { resolveKey: KeyResolver; output: 'buffer' }): Promise<Buffer>;
export function open(input: OpenInput & { resolveKey: KeyResolver; value: string; output?: undefined }): Promise<string>;
export function open(input: OpenInput & { resolveKey: KeyResolver; value: Buffer; output?: undefined }): Promise<Buffer>;
export function open(input: OpenInput & { resolveKey: KeyResolver }): Promise<string | Buffer>;
export async function open(input: OpenInput & { resolveKey: KeyResolver }): Promise<string | Buffer> {
    const parsed = parse(input.value);
    return decrypt(parsed, await input.resolveKey(parsed.kid), input);
}

/** `open` for a caller that already holds its keys: the resolver answers at once. */
export function openSync(input: OpenInput & { resolveKey: SyncKeyResolver; output: 'utf8' }): string;
export function openSync(input: OpenInput & { resolveKey: SyncKeyResolver; output: 'buffer' }): Buffer;
export function openSync(input: OpenInput & { resolveKey: SyncKeyResolver; value: string; output?: undefined }): string;
export function openSync(input: OpenInput & { resolveKey: SyncKeyResolver; value: Buffer; output?: undefined }): Buffer;
export function openSync(input: OpenInput & { resolveKey: SyncKeyResolver }): string | Buffer;
export function openSync(input: OpenInput & { resolveKey: SyncKeyResolver }): string | Buffer {
    const parsed = parse(input.value);
    return decrypt(parsed, input.resolveKey(parsed.kid), input);
}

export interface ReadEitherInput<L> extends OpenInput {
    resolveKey: KeyResolver;
    /** The helper's own reader for the format it wrote before. */
    legacy: (value: string | Buffer) => Promise<L> | L;
    /** Called once per value read in an older format, with the purpose. */
    onLegacy?: (purpose: string) => void;
}

/** Read a stored value that is either an envelope of this format or one of the helper's older ones. */
export async function readEither<L>(input: ReadEitherInput<L>): Promise<string | Buffer | L> {
    if (isV2(input.value)) return open(input);
    input.onLegacy?.(input.purpose);
    return input.legacy(input.value);
}
