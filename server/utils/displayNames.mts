/**
 * Which names are fit to be shown to a person or printed on a document.
 *
 * Two kinds of stored name are plumbing, not names:
 *   - an organisation named after the Nextcloud it was created from
 *     ("Nextcloud", "Nextcloud (nc.example.org)", a bare host name or an id);
 *   - an account named after its role ("Admin", "root", "test").
 * Callers leave such a name out instead of printing it. Nothing is renamed in
 * the database.
 */

/** Account names that describe a role, not a person (compared in lower case). */
export const ROLE_LIKE_ACCOUNT_NAMES: readonly string[] = Object.freeze([
    'admin', 'administrator', 'root', 'user', 'test',
]);

const GENERIC_ORG_NAMES = new Set(['nextcloud', 'bee flow', 'organisation', 'organization', 'default']);

function squash(value: unknown): string {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** True when the text reads as a host name or an identifier, not as a name. */
function looksLikeIdentifier(text: string): boolean {
    if (/\s/.test(text)) return false;
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(text)) return true;
    return /^(nc|org)-[a-z0-9-]+$/i.test(text) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(text);
}

/**
 * The organisation's own display name, or '' when the only name known is an
 * instance label.
 *
 * @param name  the stored organisation name
 * @param orgId the organisation id; a name equal to it is not a name
 */
export function realOrgName(name: unknown, orgId?: unknown): string {
    let text = squash(name);
    if (!text) return '';
    if (orgId != null && text.toLowerCase() === String(orgId).trim().toLowerCase()) return '';
    // "<theming name> (<instance>)": keep the theming name unless it is the generic one.
    const labelled = /^(.*?)\s*\(([^\s()]+)\)$/.exec(text);
    if (labelled) {
        const base = (labelled[1] || '').trim();
        const instance = labelled[2] || '';
        const genericBase = !base || GENERIC_ORG_NAMES.has(base.toLowerCase());
        if (genericBase) return '';
        if (looksLikeIdentifier(instance) || instance.includes('.')) text = base;
    }
    if (GENERIC_ORG_NAMES.has(text.toLowerCase())) return '';
    if (looksLikeIdentifier(text)) return '';
    return text;
}

/** The person's name, or '' when the name is a role-like account name. */
export function realPersonName(name: unknown): string {
    const text = squash(name);
    if (!text) return '';
    return ROLE_LIKE_ACCOUNT_NAMES.includes(text.toLowerCase()) ? '' : text;
}
