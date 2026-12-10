import useTranslation from '@/hooks/useTranslation';

import { canIndex, canWordSearch, withFieldFlag } from './fieldIndexing';
import type { ModelField } from './tablesManagerModel';

const CHECK_CLS = 'accent-[var(--accent-primary)]';

interface Props {
    field: ModelField;
    update: (next: ModelField) => void;
    disabled: boolean;
}

/**
 * 'Indexed' and 'Word search' next to Required / Unique. Rendered only for an
 * own-storage table: a linked table's columns live in the Studio table.
 */
export default function FieldIndexToggles({ field, update, disabled }: Props) {
    const { t } = useTranslation();
    const indexable = canIndex(field);
    const searchable = canWordSearch(field);
    if (!indexable && !searchable) return null;
    return (
        <>
            {indexable ? (
                <label className="inline-flex items-center gap-1.5 cursor-pointer" title={t('studio_field_index.indexed_help', 'Filtering and sorting on this field stay fast on a large table.')}>
                    <input type="checkbox" className={CHECK_CLS} checked={field.indexed === true} disabled={disabled}
                        onChange={(e) => update(withFieldFlag(field, 'indexed', e.target.checked))} />
                    {t('studio_field_index.indexed', 'Indexed')}
                </label>
            ) : null}
            {searchable ? (
                <label className="inline-flex items-center gap-1.5 cursor-pointer" title={t('studio_field_index.word_search_help', 'Find rows by the words in this field, quickly, also on a large table.')}>
                    <input type="checkbox" className={CHECK_CLS} checked={field.fulltext === true} disabled={disabled}
                        onChange={(e) => update(withFieldFlag(field, 'fulltext', e.target.checked))} />
                    {t('studio_field_index.word_search', 'Word search')}
                </label>
            ) : null}
        </>
    );
}

/** One line under the row, for the options that are switched on or offered. */
export function FieldIndexHelp({ field }: { field: ModelField }) {
    const { t } = useTranslation();
    if (!canIndex(field) && !canWordSearch(field)) return null;
    return (
        <p className="text-[11px] text-[var(--text-tertiary)]">
            {canWordSearch(field)
                ? t('studio_field_index.help_both', 'Indexed keeps filtering and sorting fast on a large table. Word search lets the app find rows by the words in this field.')
                : t('studio_field_index.help_indexed', 'Indexed keeps filtering and sorting on this field fast on a large table.')}
        </p>
    );
}
