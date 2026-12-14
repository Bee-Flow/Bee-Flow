import type { MouseHandlerDataParam } from 'recharts';

/** What a click on a chart says: the row an older payload carried, the index of the category, and the series and place it came from. */
export interface ChartHit { payload: unknown; index: number; series: string | null; x?: number; y?: number }

type ClickState = MouseHandlerDataParam & { activePayload?: { payload?: unknown; dataKey?: unknown }[] };

/** recharts 3 names the clicked category by index (activeTooltipIndex) and the series by activeDataKey; an older payload is still read. */
export function chartHit(state: ClickState | undefined): ChartHit {
    const hit = state?.activePayload?.[0];
    const series = typeof hit?.dataKey === 'string' ? hit.dataKey : typeof state?.activeDataKey === 'string' ? state.activeDataKey : null;
    return { payload: hit?.payload, index: Number(state?.activeTooltipIndex), series, x: state?.activeCoordinate?.x, y: state?.activeCoordinate?.y };
}
