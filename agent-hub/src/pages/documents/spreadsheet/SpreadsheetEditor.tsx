// A SPREADSHEET: 26 columns of cells that hold text, numbers or formulas
// ("=SUM(A1:A5)"), shown as their results. Saved cell by cell as it is typed
// (useSheet); a viewer reads and copies, nothing more. The AI works on it from the
// regular chat: Edit opens one with the sheet beside it, and beside a chat the tab
// and selection go along with every message (sheetPlace); what the chat writes
// lands here as one undo step (useSheet).

import React, { useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { People, StudioDocument } from '../documentQueries';
import SaveStatusChip from '../editor/SaveStatusChip';
import SheetBar from './SheetBar';
import FormulaBar from './FormulaBar';
import SheetChartCreator from './SheetChartCreator';
import useSheetCharts from './useSheetCharts';
import { chartsOnTab, type SheetChartConfig } from './sheetCharts';
import SheetGrid from './SheetGrid';
import SheetStatusBar from './SheetStatusBar';
import SheetTools from './SheetTools';
import SheetTabs from './SheetTabs';
import SheetEditorNotices from './SheetEditorNotices';
import { SheetLoadError, SheetSkeleton } from './SheetStates';
import { sheetErrorText } from './sheetErrorText';
import { selectionFor } from './sheetModel';
import { useSheetPlace } from './sheetPlace';
import useGridState from './useGridState';
import useSheet from './useSheet';
import useSheetActions from './useSheetActions';
import useSheetFormats from './useSheetFormats';
import SheetNumberFormatMenu from './SheetNumberFormatMenu';
import { NUMBER_FORMAT_CHOICES, choiceOf, formatRangeOf, type NumberFormatChoice } from './sheetNumberFormats';
import { editInChatAction, withSave } from '../editor/editInChat';
import { logger } from '@/utils/logger';

export interface SpreadsheetEditorProps {
    initial: StudioDocument;
    people: People;
    variant: 'page' | 'panel';
    currentUser: { id: string; name?: string } | null;
    onBack?: () => void;
    onRenamed?: (doc: StudioDocument) => void;
    /** Beside the chat: open this spreadsheet in Studio. */
    onOpenInStudio?: (id: string) => void;
}

const FORMULA_BAR_KEY = 'sheetFormulaBarVisible';

/** On, until the reader switches it off. */
function storedFormulaBar(): boolean {
    try { return localStorage.getItem(FORMULA_BAR_KEY) !== '0'; } catch { return true; }
}

export default function SpreadsheetEditor({ initial, variant, currentUser, onBack, onRenamed, onOpenInStudio }: SpreadsheetEditorProps) {
    const { t } = useTranslation();
    const sheet = useSheet(initial.id);
    const grid = useGridState({
        cells: sheet.cells, readOnly: sheet.readOnly, usedRows: sheet.usedRows, columns: sheet.columns, computed: sheet.computed,
        onCommit: sheet.setCells, onUndo: sheet.undo, onRedo: sheet.redo,
    });
    const gridRef = useRef<HTMLElement | null>(null);
    const charts = useSheetCharts(initial);
    const formats = useSheetFormats(initial.id, sheet);
    const chooseFormat = (choice: NumberFormatChoice) => {
        void formats.setFormat(formatRangeOf(grid.range, grid.kind), NUMBER_FORMAT_CHOICES.find((c) => c.id === choice)?.format ?? null);
        gridRef.current?.focus();
    };
    const [chartCreatorOpen, setChartCreatorOpen] = useState(false);
    const [formulaBarVisible, setFormulaBarVisible] = useState(storedFormulaBar);
    const showFormulaBar = (open: boolean) => {
        setFormulaBarVisible(open);
        try { localStorage.setItem(FORMULA_BAR_KEY, open ? '1' : '0'); } catch (err) { logger.debug('the choice just does not outlive the page', err); }
    };
    const toggleFormulaBar = () => showFormulaBar(!formulaBarVisible);
    const selection = selectionFor(grid.range, grid.kind, sheet.usedRows, grid.columns);
    const page = useSheetActions({ initial, sheet, onBack, onRenamed });
    // Focus leaving the bar and the grid sends what is queued.
    const onBlur = (e: React.FocusEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) sheet.flush().catch(() => undefined);
    };
    const ready = !sheet.loading && !sheet.loadError;
    const isPanel = variant === 'panel';
    useSheetPlace(initial.id, isPanel && ready, { tab: sheet.activeTab, selection, selectionKind: grid.kind });
    // Beside the chat the back button closes the panel.
    const backLabel = isPanel ? t('documents.close', 'Close') : t('documents.back', 'Back to Documents');

    return (
        <div className="relative flex flex-col h-full min-h-0 bg-[var(--bg-primary)]" data-testid="spreadsheet-editor">
            <SheetBar initial={initial} name={page.name} isPanel={isPanel} readOnly={sheet.readOnly} ready={ready} currentUserId={currentUser?.id ?? null}
                status={sheet.readOnly
                    ? <span className="text-[11px] text-[var(--text-tertiary)]" data-testid="sheet-view-only">{t('spreadsheet.view_only', 'View only')}</span>
                    : <SaveStatusChip state={sheet.status} lastSavedAt={sheet.savedAt} onRetry={sheet.retry} />}
                onLeave={() => { if (onBack) page.leave().catch(() => undefined); }}
                onRename={(next) => { page.rename(next).catch(() => undefined); }}
                onEdit={withSave(sheet.flush, editInChatAction(initial, isPanel))}
                downloading={page.downloading} onDownload={(format) => { page.download(format).catch(() => undefined); }}
                onOpenInStudio={isPanel && onOpenInStudio ? () => { page.openIn(() => onOpenInStudio(initial.id)).catch(() => undefined); } : undefined} />
            <SheetTools sheet={sheet} grid={grid} ready={ready} formulaBar={formulaBarVisible} onFormulaBar={toggleFormulaBar}
                chartOpen={chartCreatorOpen} onChart={() => setChartCreatorOpen((o) => !o)} onUsed={() => gridRef.current?.focus()} empty={ready && Object.keys(sheet.cells).length === 0}
                formatMenu={<SheetNumberFormatMenu chosen={choiceOf(sheet.formatOf(grid.activeName))} locale={sheet.locale} disabled={!ready} onChoose={chooseFormat} />} />
            <SheetEditorNotices
                sheet={sheet} notice={page.notice} chartError={chartCreatorOpen ? null : charts.error} formatError={formats.error}
                limit={grid.limit} onDismissLimit={grid.clearLimit} unsaved={page.unsaved}
            />
            {/* mounted per opening, so the form starts from the current selection */}
            {chartCreatorOpen && !sheet.readOnly && (
                <SheetChartCreator
                    open
                    onClose={() => setChartCreatorOpen(false)}
                    onCreate={(config: SheetChartConfig) => charts.addChart({ ...config, tab: sheet.activeTab })}
                    selection={selection}
                    selectionKind={grid.kind}
                    activeCell={grid.activeName}
                    columns={sheet.columns}
                />
            )}
            {sheet.loading && <SheetSkeleton />}
            {sheet.loadError && (
                <SheetLoadError
                    message={sheetErrorText(sheet.loadError, t, t('spreadsheet.load_failed', 'Could not load the spreadsheet.'))}
                    onRetry={sheet.reload} onBack={onBack} backLabel={backLabel}
                />
            )}
            {ready && (
                <div className="@container/bee relative flex-1 min-h-0 flex">
                    <div className="flex-1 min-w-0 min-h-0 flex flex-col" onBlur={onBlur}>
                        {formulaBarVisible && <FormulaBar grid={grid} readOnly={sheet.readOnly} locale={sheet.locale} onDone={() => gridRef.current?.focus()} />}
                        <SheetGrid grid={grid} cells={sheet.cells} computed={sheet.computed} readOnly={sheet.readOnly} flashed={sheet.flashed} formatOf={sheet.formatOf} locale={sheet.locale} containerRef={gridRef} onToggleFormulaBar={toggleFormulaBar} charts={chartsOnTab(charts.charts, sheet.activeTab)} onRemoveChart={(chartId) => { charts.removeChart(chartId).catch(() => undefined); }} />
                        <SheetStatusBar range={grid.range} kind={grid.kind} computed={sheet.computed} usedRows={sheet.usedRows} usedCols={grid.usedCols} />
                        <SheetTabs
                            tabs={sheet.tabs}
                            activeTab={sheet.activeTab}
                            readOnly={sheet.readOnly}
                            onChange={page.tabs.show}
                            onAdd={page.tabs.add}
                            onRename={page.tabs.rename}
                            // a removed tab takes its charts along on the server: show that list
                            onDelete={async (tabId) => { await page.tabs.remove(tabId); await charts.reload(); }}
                        />
                    </div>
                </div>
            )}
        </div>
    );
}
