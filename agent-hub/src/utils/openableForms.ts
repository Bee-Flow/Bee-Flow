/**
 * The forms this person can fill in, of what GET /api/automation/forms lists. A row says whether the visitor gate
 * lets them in (`canOpen`) and whether the form answers at all (`live`); a row without the flag predates it.
 */
export function openableForms<F>(forms: unknown): F[] {
    if (!Array.isArray(forms)) return [];
    return forms.filter((f: { canOpen?: unknown; live?: unknown } | null) => !!f && f.canOpen !== false && f.live !== false) as F[];
}
