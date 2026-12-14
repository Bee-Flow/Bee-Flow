/**
 * The name of a component property in the generic inspector, in the person's language. Every
 * property of the catalog has a key in the `studio_spec_props` namespace
 * (server/i18n/defaults/en/studio_spec_props.js, held level with the catalog by
 * specPropLabel.test.ts); a property the catalog gains later falls back to its humanized key.
 */
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { humanize } from './specProps';

/** "Rows per page" / "Rijen per pagina" for `pageSize`. */
export function specPropLabel(key: string, t: TranslateFn): string {
    return t(`studio_spec_props.${key}`, humanize(key));
}

/** specPropLabel for one key, from the translation context. */
export function useSpecPropLabel(key: string): string {
    const { t } = useTranslation();
    return specPropLabel(key, t);
}

/**
 * The one-line description of a property under its control (`studio_spec_hints.<type>.<prop>`).
 * The catalog's own description is English: it shows only to a person reading English, so a
 * property without a translated hint shows none rather than English.
 */
export function specPropHint(type: string, key: string, firstLine: string | undefined, t: TranslateFn, locale: string): string | undefined {
    const english = !locale || locale.toLowerCase().startsWith('en');
    return t(`studio_spec_hints.${type}.${key}`, english ? firstLine ?? '' : '') || undefined;
}

/** The name of one option of an enum property (`studio_spec_values.<prop>.<value>`), else the value itself. */
export function specValueLabel(key: string, value: unknown, t: TranslateFn): string {
    return t(`studio_spec_values.${key}.${String(value)}`, String(value));
}
