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
