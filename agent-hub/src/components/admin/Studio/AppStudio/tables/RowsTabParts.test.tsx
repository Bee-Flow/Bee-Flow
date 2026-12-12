import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import toast from '@/components/shared/Toast';
import { RowsCell, reportCellSaveError, rowCountLabelFor } from './RowsTabParts';
import type { RowsField } from './RowsTab.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { RowRecord } from './recordsApi';

const t: TranslateFn = (_key, fallback, params) => {
    const text = typeof fallback === 'string' ? fallback : '';
    const values = (typeof fallback === 'object' ? fallback : params) || {};
    return text.replace(/\{(\w+)\}/g, (_m, name: string) => String(values[name] ?? ''));
};

afterEach(() => { vi.restoreAllMocks(); });

describe('rowCountLabelFor', () => {
    it('says one row or many, and "so far" while there are more pages', () => {
        expect(rowCountLabelFor(t, 1, null, 'Tasks')).toBe('1 row in Tasks');
        expect(rowCountLabelFor(t, 1, 'c1', 'Tasks')).toBe('1 row so far in Tasks');
        expect(rowCountLabelFor(t, 3, null, 'Tasks')).toBe('3 rows in Tasks');
        expect(rowCountLabelFor(t, 0, 'c1', 'Tasks')).toBe('0 rows so far in Tasks');
    });
});

describe('reportCellSaveError', () => {
    it('replaces the row with the winning version on a conflict', () => {
        const error = vi.spyOn(toast, 'error').mockImplementation(() => 0);
        let rows: RowRecord[] = [{ id: 'a', name: 'mine' }, { id: 'b', name: 'other' }];
        const setRows = (next: RowRecord[] | ((cur: RowRecord[]) => RowRecord[])) => {
            rows = typeof next === 'function' ? next(rows) : next;
        };
        reportCellSaveError({ code: 'record_conflict', body: { record: { id: 'a', name: 'theirs' } } }, 'a', setRows, t);
        expect(rows).toEqual([{ id: 'a', name: 'theirs' }, { id: 'b', name: 'other' }]);
        expect(error).toHaveBeenCalledWith(expect.stringMatching(/Someone else changed this row/));
    });

    it('shows the error message otherwise and leaves the rows alone', () => {
        const error = vi.spyOn(toast, 'error').mockImplementation(() => 0);
        const setRows = vi.fn();
        reportCellSaveError(new Error('boom'), 'a', setRows, t);
        expect(setRows).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith('boom');
    });
});

describe('RowsCell', () => {
    const cell = (field: RowsField, value: unknown, relationRows: RowRecord[] | null = null) => render(
        <RowsCell row={{ id: 'r1', [field.key]: value }} field={field} isEditing={false} saving={false} relationRows={relationRows} relationTable={null}
            onCommit={() => {}} onEdit={() => {}} onCancel={() => {}} />,
    );

    it('a relation shows the row it points at by its display value, not its id', () => {
        cell({ key: 'customer', type: 'relation', relation: { table: 'tbl_c', displayField: 'name' } } as RowsField, 'c7', [{ id: 'c7', name: 'North Shop' }]);
        expect(screen.getByRole('button').textContent).toBe('North Shop');
    });

    it('a date is written in the person\'s locale', () => {
        cell({ key: 'due', type: 'date' } as RowsField, '2026-03-14');
        expect(screen.getByRole('button').textContent).toBe('14 Mar 2026');
    });
});
