import { describe, expect, it } from 'vitest';
import { migrationFailureMessage } from './migrationFailureMessage';
import type { TranslateFn } from '@/hooks/useTranslation';

/** The English default with its variables filled in, and the key in front so a test can tell which message it was. */
const t: TranslateFn = (key, fallback, vars) => {
    const text = (typeof fallback === 'string' ? fallback : '').replace(/\{(\w+)\}/g, (_m, name: string) => String(vars?.[name] ?? ''));
    return `${key}|${text}`;
};

describe('migrationFailureMessage', () => {
    it('names the stored computed fields that still read a column', () => {
        const message = migrationFailureMessage({ reason: 'dependent_computed', table: 'price_list', field: 'brand', dependents: ['brand_norm', 'label'] }, t);
        expect(message).toBe('studio_apps_migrate.dependent_computed_named|price_list.brand: the stored computed fields brand_norm, label still read this column. Change or remove them in the same save. Nothing was saved.');
    });

    it('says the same without names when the data model knows none', () => {
        expect(migrationFailureMessage({ reason: 'dependent_computed', table: 'price_list', field: 'brand' }, t))
            .toMatch(/^studio_apps_migrate\.dependent_computed\|price_list\.brand: a stored computed field still reads this column/);
        expect(migrationFailureMessage({ reason: 'generated_chain', table: 'price_list', field: 'label', dependents: [] }, t))
            .toMatch(/^studio_apps_migrate\.generated_chain\|price_list\.label: this database does not let/);
    });

    it('names what a stored computed field reads when the database refuses the chain', () => {
        expect(migrationFailureMessage({ reason: 'generated_chain', table: 'price_list', field: 'label', dependents: ['brand_norm'] }, t))
            .toBe('studio_apps_migrate.generated_chain_named|price_list.label: this database does not let a stored computed field read another one (brand_norm). Nothing was saved.');
    });

    it('has a sentence for every other fixed reason, and one for a reason it does not know', () => {
        const keyOf = (reason: string) => migrationFailureMessage({ reason, table: 't', field: 'f' }, t).split('|')[0];
        expect(keyOf('division_by_zero')).toBe('studio_apps_tables.migration.division_by_zero');
        expect(keyOf('unknown_column')).toBe('studio_apps_tables.migration.unknown_column');
        expect(keyOf('duplicate_values')).toBe('studio_apps_tables.migration.duplicate_values');
        expect(keyOf('unknown_function')).toBe('studio_apps_migrate.unknown_function');
        expect(keyOf('not_deterministic')).toBe('studio_apps_migrate.not_deterministic');
        expect(keyOf('indexed_column')).toBe('studio_apps_migrate.indexed_column');
        expect(keyOf('timeout')).toBe('studio_apps_migrate.timeout');
        expect(keyOf('something_new')).toBe('studio_apps_tables.migration.failed');
        expect(migrationFailureMessage(null, t)).toBe('studio_apps_tables.migration.failed|: the database refused the change. Nothing was saved.');
    });
});
