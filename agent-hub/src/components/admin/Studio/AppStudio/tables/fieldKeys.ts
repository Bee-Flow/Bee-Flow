// The keys and ids of the fields of a data model table (server grammar KEY_RE: a lowercase letter,
// then letters, digits and underscores): a key is a real column name, so it is slugified as the
// person types and never collides with a system column.

const SYSTEM_COLUMNS = new Set(['id', 'created_at', 'updated_at', 'created_by', 'org_id']);

function randHex(n: number): string {
    let s = '';
    // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- a local schema id for a new field, not a secret or a token
    while (s.length < n) s += Math.floor(Math.random() * 16).toString(16);
    return s.slice(0, n);
}
export function newFieldId(): string { return `fld_${randHex(6)}`; }

/** Slugify free text into a valid, non-system field key (letters/digits/_). */
export function slugifyKey(input: unknown): string {
    let k = String(input || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').replace(/_+/g, '_').replace(/^_|_$/g, '');
    if (!k) k = `field_${randHex(4)}`;
    if (SYSTEM_COLUMNS.has(k)) k = `${k}_field`;
    return k.slice(0, 63);
}

/** The name a field gets from its column name while it has none of its own: "due_date" reads "Due date". */
export function nameFromKey(key: string): string {
    const words = key.replace(/_+/g, ' ').trim();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}
