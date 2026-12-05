// "{name}" placeholders filled in, with nothing else attached: a module a node-environment
// suite can import without pulling the translation chain (useTranslation.tsx re-exports it).

type TranslateParams = Record<string, unknown>;

/**
 * `{name}` → the value, LITERALLY.
 *
 * One implementation for the provider and for the fallback beneath it, and with a
 * replacement FUNCTION instead of a replacement STRING. In a replacement string,
 * `$&`, `` $` ``, `$'` and `$1`..`$9` are special, and the values that come through
 * here are user input: a file name, a table name, a path.
 * `t('Unsupported characters in "{segment}"', { segment: 'a$&b.txt' })` thus gave
 * `Unsupported characters in "a{segment}b.txt"`: precisely the message that exists
 * because the name contains odd characters, with the name scrubbed out of it.
 * A function as the second argument of `replace` does not know those characters.
 */
export function interpolate(value: string, params?: TranslateParams | string | null): string {
    if (!params || typeof params !== 'object') return value;
    let out = value;
    for (const [k, v] of Object.entries(params)) {
        const literal = String(v);
        out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), () => literal);
    }
    return out;
}
