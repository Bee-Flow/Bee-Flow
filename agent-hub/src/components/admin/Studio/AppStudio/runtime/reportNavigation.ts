import type { ReportFilter } from './reportClauses';
import { useRuntime } from './RuntimeContext';
import { standaloneUi, useUiStore, type UiStore } from './uiState';

/**
 * Drill-through: open another screen of the app that starts from the filters of this one (and
 * from what was clicked, when something was). The screen it opens holds them as its own filters,
 * so its visuals follow them and the person can take them off one by one.
 */
export function openScreenWithFilters({ from, target, navigate, leave, extra, ui = standaloneUi }: {
    ui?: UiStore;
    from: string;
    target: string;
    navigate: ((screenId: string, params?: unknown) => void) | null | undefined;
    /** A filter of this screen that is not carried (the chart's own cross-filter). */
    leave?: string;
    extra?: ReportFilter | null;
}): void {
    if (!target || !navigate || !from) return;
    const next: Record<string, ReportFilter> = { ...(ui.getUiSnapshot().filters[from] ?? {}) };
    if (leave) delete next[leave];
    if (extra) next[extra.key] = extra;
    ui.replaceReportFilters(target, next);
    navigate(target);
}

/** What a tile of a report does on a click: open the screen it points at with this screen's filters (`open` is null when it points nowhere or nothing navigates). */
export function useDrillOpen(drillTarget: unknown, live: boolean): { open: (() => void) | null; target: string } {
    const ui = useUiStore();
    const { scope, mode, navigate } = useRuntime();
    const target = mode === 'run' && live && typeof drillTarget === 'string' ? drillTarget : '';
    const from = typeof scope?.screen?.id === 'string' ? scope.screen.id : '';
    return { open: target && navigate && from ? () => openScreenWithFilters({ from, target, navigate, ui }) : null, target };
}
