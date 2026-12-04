// What the selection is called, in words (the status bar).

import type { TranslateFn } from '@/hooks/useTranslation';
import { cellName, columnName } from './sheetEngine';
import type { Range, SelectionKind } from './sheetModel';

/** "C2", "C2:C40", "column C", "columns B–D", "row 3", "rows 3–5". */
export function selectionLabel(t: TranslateFn, r: Range, kind: SelectionKind): string {
    if (kind === 'columns') {
        return r.c1 === r.c2
            ? t('spreadsheet.select.column', 'column {name}', { name: columnName(r.c1) })
            : t('spreadsheet.select.columns', 'columns {from}–{to}', { from: columnName(r.c1), to: columnName(r.c2) });
    }
    if (kind === 'rows') {
        return r.r1 === r.r2
            ? t('spreadsheet.select.row', 'row {n}', { n: r.r1 + 1 })
            : t('spreadsheet.select.rows', 'rows {from}–{to}', { from: r.r1 + 1, to: r.r2 + 1 });
    }
    const from = cellName(r.c1, r.r1);
    return kind === 'cell' ? from : `${from}:${cellName(r.c2, r.r2)}`;
}
