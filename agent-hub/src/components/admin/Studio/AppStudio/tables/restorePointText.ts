/**
 * What the table panel says about restore points, in the person's language: the line of a removed
 * field or of cleared values (one value or many, until a day or until the app is removed), the
 * toast once they are back, and what deleting a table keeps. Pure: no React.
 */
import type { TranslateFn } from '@/hooks/useTranslation';

import type { RestorePoint } from './fieldChangeApi';
import { untilText } from './fieldChangeText';
import { fieldTypeWord } from './fieldTypeWords';

type PointField = RestorePoint['fields'][number];

const nameOf = (field: PointField): string => field.name || field.key;

/** "Amount: 12 values kept until 31 Dec 2026", "Amount: 1 value that did not fit Number is kept until the app is removed". */
export function pointLineText(t: TranslateFn, point: Pick<RestorePoint, 'rows' | 'expiresAt'>, field: PointField, locale: string): string {
    const values = { field: nameOf(field), rows: point.rows, date: untilText(point.expiresAt, locale), type: fieldTypeWord(t, field.clearedTo || '') };
    const one = point.rows === 1;
    if (field.clearedTo) {
        if (!point.expiresAt) {
            return one
                ? t('studio_tests.removed_cleared_kept_one', '{field}: 1 value that did not fit {type} is kept until the app is removed', values)
                : t('studio_tests.removed_cleared_kept', '{field}: {rows} values that did not fit {type} are kept until the app is removed', values);
        }
        return one
            ? t('studio_tests.removed_cleared_until_one', '{field}: 1 value that did not fit {type} is kept until {date}', values)
            : t('studio_tests.removed_cleared_until', '{field}: {rows} values that did not fit {type} are kept until {date}', values);
    }
    if (!point.expiresAt) {
        return one
            ? t('studio_tests.removed_kept_one', '{field}: 1 value kept until the app is removed', values)
            : t('studio_tests.removed_kept', '{field}: {rows} values kept until the app is removed', values);
    }
    return one
        ? t('studio_tests.removed_until_one', '{field}: 1 value kept until {date}', values)
        : t('studio_tests.removed_until', '{field}: {rows} values kept until {date}', values);
}

/** The toast once a field or its cleared values are back. `type`: the type the field has again (logical: a whole number is its own). */
export function restoredText(t: TranslateFn, field: PointField, rows: number): string {
    const values = { field: nameOf(field), rows, type: fieldTypeWord(t, field.type || 'text') };
    if (field.clearedTo) {
        return rows === 1
            ? t('studio_tests.removed_cleared_restored_one', '{field} is {type} again, and 1 value is back.', values)
            : t('studio_tests.removed_cleared_restored', '{field} is {type} again, and {rows} values are back.', values);
    }
    return rows === 1
        ? t('studio_tests.removed_restored_place_one', '{field} is back in its place, with 1 value.', values)
        : t('studio_tests.removed_restored_place', '{field} is back in its place, with {rows} values.', values);
}

/**
 * What deleting a table says: a draft table only leaves the draft; a linked table leaves the app
 * while its rows stay in the data table it reads; a saved table goes with its rows, which `kept`
 * says are kept in a restore point (or, on a server without them, are not).
 */
export function deleteTableText(t: TranslateFn, table: { saved: boolean; linked: boolean }, kept: string): string {
    if (!table.saved) return t('studio_tests.dm_delete_unsaved', 'This table was never saved: it only goes from the draft.');
    if (table.linked) return t('studio_tests.dm_delete_linked', 'The table goes from the app when you save. Its rows stay in the data table it is linked to.');
    return `${t('studio_tests.dm_delete_kept', 'The table goes when you save, with its rows.')} ${kept}`;
}
