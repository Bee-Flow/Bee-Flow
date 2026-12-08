/**
 * App Studio data model: the reason the database refused a change to a table that
 * holds rows, in the owner's words. The server sends a fixed reason id
 * (server/stores/studioAppData/migrationPreview.mts FAILURE_REASONS), the field
 * the failing step was about and, for two reasons, the stored computed fields
 * the data model ties to it; never the database's own text.
 */

import type { TranslateFn } from '@/hooks/useTranslation';

export interface MigrationFailure {
    reason?: string;
    table?: string;
    field?: string;
    kind?: string;
    /** dependent_computed: the fields that read the column; generated_chain: the fields the expression reads. */
    dependents?: string[];
}

/** A reason that names other fields when the data model knows them. */
function withFields(failure: MigrationFailure, field: string, t: TranslateFn): string | null {
    const fields = (failure.dependents || []).join(', ');
    if (failure.reason === 'dependent_computed') {
        return fields
            ? t('studio_apps_migrate.dependent_computed_named', '{field}: the stored computed fields {fields} still read this column. Change or remove them in the same save. Nothing was saved.', { field, fields })
            : t('studio_apps_migrate.dependent_computed', '{field}: a stored computed field still reads this column, so it cannot be changed or removed. Nothing was saved.', { field });
    }
    if (failure.reason === 'generated_chain') {
        return fields
            ? t('studio_apps_migrate.generated_chain_named', '{field}: this database does not let a stored computed field read another one ({fields}). Nothing was saved.', { field, fields })
            : t('studio_apps_migrate.generated_chain', '{field}: this database does not let a stored computed field read another stored computed field. Nothing was saved.', { field });
    }
    return null;
}

/** The fixed reason of a migration the database refused, in the owner's words. */
export function migrationFailureMessage(failure: MigrationFailure | null | undefined, t: TranslateFn): string {
    const f = failure || {};
    const field = f.field ? `${f.table}.${f.field}` : '';
    const named = withFields(f, field, t);
    if (named) return named;
    switch (f.reason) {
        case 'division_by_zero': return t('studio_apps_tables.migration.division_by_zero', '{field}: the expression divides by zero for at least one row. Nothing was saved.', { field });
        case 'unknown_column': return t('studio_apps_tables.migration.unknown_column', '{field}: the expression names a column the table does not have. Nothing was saved.', { field });
        case 'duplicate_values': return t('studio_apps_tables.migration.duplicate_values', '{field} must be unique, but rows would share a value. Nothing was saved.', { field });
        case 'unknown_function': return t('studio_apps_migrate.unknown_function', '{field}: the expression calls a function this database does not have. Nothing was saved.', { field });
        case 'not_deterministic': return t('studio_apps_migrate.not_deterministic', '{field}: a stored computed field may only use functions that always give the same answer for the same row. Nothing was saved.', { field });
        case 'indexed_column': return t('studio_apps_migrate.indexed_column', '{field}: an index outside the data model still uses this column. Nothing was saved.', { field });
        case 'timeout': return t('studio_apps_migrate.timeout', '{field}: the change took longer than the database allows. Nothing was saved.', { field });
        default: return t('studio_apps_tables.migration.failed', '{field}: the database refused the change. Nothing was saved.', { field });
    }
}
