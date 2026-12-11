/**
 * The secrets of the `ai` config record (provider API keys and the like) live in sealed config
 * rows of their own; the record keeps only a reference to each (`<field>Ref`).
 *
 *   providers[i].apiKey             -> providers[i].apiKeyRef            ai_secret:provider:<id>:apiKey
 *   providers[i].serviceAccountKey  -> providers[i].serviceAccountKeyRef ai_secret:provider:<id>:serviceAccountKey
 *   apiKey / lakeraApiKey / mistralOcrApiKey -> <field>Ref                ai_secret:<field>
 *
 * configStore resolves the references when the record is read, so a reader sees `apiKey` as
 * before, and moves an inline value into its sealed row when the record is written (a value that
 * did not change is not written again). A row of its own is removed with the provider it belongs
 * to. A reference may also name another sealed config row (a vendor key such as
 * `claude_api_key`); that row is read, never written or removed from here.
 *
 * Pure functions over the record: the reading and writing of the rows is configStore's.
 */

export const AI_CONFIG_KEY = 'ai';
export const OWN_REF_PREFIX = 'ai_secret:';

const PROVIDER_FIELDS = ['apiKey', 'serviceAccountKey'] as const;
const TOP_FIELDS = ['apiKey', 'lakeraApiKey', 'mistralOcrApiKey'] as const;

type Obj = Record<string, unknown>;
type Holder = { obj: Obj; fields: readonly string[]; providerId: string | null };

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const refFieldOf = (field: string): string => `${field}Ref`;

/**
 * The key of a provider row that IS a vendor secret: the row references that
 * sealed secret instead of holding a copy of it. Reading the `ai` record
 * resolves `apiKeyRef`, so a reader still finds `apiKey`.
 */
export const vendorKey = (secretName: string, value: string): { apiKey: string; apiKeyRef: string } => ({ apiKey: value, apiKeyRef: secretName });

/** The name of the sealed row a field of its own is kept in. */
export function ownRef(providerId: string | null, field: string): string {
    return providerId === null ? `${OWN_REF_PREFIX}${field}` : `${OWN_REF_PREFIX}provider:${providerId}:${field}`;
}

/** The objects in a record that hold secret fields: the record itself and each provider with an id. */
function holders(record: Obj): Holder[] {
    const out: Holder[] = [{ obj: record, fields: TOP_FIELDS, providerId: null }];
    const providers = Array.isArray(record.providers) ? record.providers : [];
    for (const p of providers) {
        if (isObj(p) && typeof p.id === 'string' && p.id) out.push({ obj: p, fields: PROVIDER_FIELDS, providerId: p.id });
    }
    return out;
}

/** Every reference in a record. */
export function refsIn(record: unknown): string[] {
    if (!isObj(record)) return [];
    const out = new Set<string>();
    for (const { obj, fields } of holders(record)) {
        for (const f of fields) {
            const ref = obj[refFieldOf(f)];
            if (typeof ref === 'string' && ref) out.add(ref);
        }
    }
    return [...out];
}

/** Whether a record holds a secret inline (in the clear), as records written before did. */
export function hasInlineSecrets(record: unknown): boolean {
    if (!isObj(record)) return false;
    return holders(record).some(({ obj, fields }) => fields.some((f) => typeof obj[f] === 'string' && obj[f] !== ''));
}

/**
 * The record as it is stored, and the sealed rows to write.
 *
 * `current(ref)` is what a row holds now (null when there is none). An inline value goes to the
 * field's own row (or to the row its reference already names, when that row holds this very
 * value), and is written only when it differs from what that row holds.
 */
export function planSeal(next: unknown, current: (ref: string) => string | null): { stored: unknown; writes: Map<string, string> } {
    const writes = new Map<string, string>();
    if (!isObj(next)) return { stored: next, writes };
    const stored = structuredClone(next);
    for (const { obj, fields, providerId } of holders(stored)) {
        for (const f of fields) {
            const rf = refFieldOf(f);
            const value = obj[f];
            const ref = typeof obj[rf] === 'string' && obj[rf] ? String(obj[rf]) : null;
            delete obj[f];
            if (typeof value !== 'string' || value === '') continue;
            const target = ref && (ref.startsWith(OWN_REF_PREFIX) || current(ref) === value) ? ref : ownRef(providerId, f);
            if (current(target) !== value) writes.set(target, value);
            obj[rf] = target;
        }
    }
    return { stored, writes };
}

/** A copy of a stored record with every referenced value filled in ('' where a row is missing). */
export function resolveRefs(stored: unknown, secrets: ReadonlyMap<string, string | null>): unknown {
    if (!isObj(stored)) return stored;
    const out = structuredClone(stored);
    for (const { obj, fields } of holders(out)) {
        for (const f of fields) {
            const ref = obj[refFieldOf(f)];
            if (typeof ref === 'string' && ref) obj[f] = secrets.get(ref) ?? '';
        }
    }
    return out;
}

/** The rows of its own that `previous` referenced and the stored record does not, after a write that replaced it. */
export function orphanedRefs(previous: unknown, stored: unknown): string[] {
    const kept = new Set(refsIn(stored));
    return refsIn(previous).filter((r) => r.startsWith(OWN_REF_PREFIX) && !kept.has(r));
}
