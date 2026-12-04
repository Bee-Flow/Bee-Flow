// The sheet's own tools, a row under the editor bar: undo and redo, the sum of
// the numbers beside the selection, the number format of the selection, a
// chart, and the formula bar on or off.

import type { ReactNode } from 'react';
import { BarChart3, Redo2, Sigma, SquareFunction, Undo2 } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { BUTTON } from './SheetStates';
import type { GridState } from './useGridState';
import type { SheetState } from './useSheet';

export interface SheetToolsProps {
    sheet: Pick<SheetState, 'readOnly' | 'canUndo' | 'canRedo'>;
    grid: Pick<GridState, 'actions'>;
    ready: boolean;
    formulaBar: boolean;
    onFormulaBar: () => void;
    chartOpen: boolean;
    onChart: () => void;
    /** A cell tool was used: the keyboard goes back to the cells (Ctrl+Z undoes there). */
    onUsed: () => void;
    /** Nothing in the sheet yet: the row says how to start. */
    empty: boolean;
    /** The number format of the selected cells (./SheetNumberFormatMenu.tsx). */
    formatMenu?: ReactNode;
}

export default function SheetTools({ sheet, grid, ready, formulaBar, onFormulaBar, chartOpen, onChart, onUsed, empty, formatMenu }: SheetToolsProps) {
    const { t } = useTranslation();
    const use = (tool: () => void) => () => { tool(); onUsed(); };
    const formulaLabel = formulaBar ? t('spreadsheet.hide_formula_bar', 'Hide formula bar') : t('spreadsheet.show_formula_bar', 'Show formula bar');
    return (
        <div className="flex h-11 shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] px-4 sm:px-8" role="toolbar"
            aria-label={t('documents_editor.sheet.tools', 'Spreadsheet tools')} data-testid="sheet-tool-row">
            {!sheet.readOnly && (
                <>
                    <IconButton size="sm" icon={Undo2} label={t('documents_editor.sheet.undo', 'Undo (Ctrl+Z)')} disabled={!ready || !sheet.canUndo} onClick={use(grid.actions.undo)} />
                    <IconButton size="sm" icon={Redo2} label={t('documents_editor.sheet.redo', 'Redo (Ctrl+Y)')} disabled={!ready || !sheet.canRedo} onClick={use(grid.actions.redo)} />
                    <span className="mx-1 h-5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
                    <IconButton size="sm" icon={Sigma} label={t('documents_editor.sheet.sum', 'Add up the numbers next to the selected cell')} disabled={!ready} onClick={use(grid.actions.autoSum)} />
                    {formatMenu}
                </>
            )}
            <IconButton size="sm" icon={SquareFunction} label={formulaLabel} pressed={formulaBar} disabled={!ready} onClick={onFormulaBar} />
            {!sheet.readOnly && (
                <button type="button" className={`${BUTTON} ml-1`} onClick={onChart} aria-pressed={chartOpen} disabled={!ready}>
                    <BarChart3 size={14} aria-hidden="true" />{t('spreadsheet.chart.add', 'Add chart')}
                </button>
            )}
            {empty && !sheet.readOnly && (
                <p className="m-0 ml-3 min-w-0 truncate text-[13px] text-[var(--text-tertiary)]" data-testid="sheet-empty-hint">
                    {t('spreadsheet.empty_hint', 'Type a value or a formula such as =SUM(A1:A5)')}
                </p>
            )}
        </div>
    );
}
