import { useId } from 'react';
import {
    ChartArea, ChartBar, ChartColumn, ChartLine, Columns2, Heading1, PanelsTopLeft, PanelTop, StretchHorizontal, Rows2, SquareStack, type LucideIcon,
} from 'lucide-react';
import { DASHBOARD_FRAMES, DASHBOARD_HEADINGS, DASHBOARD_LAYOUTS, dashboardCharts } from '@shared/appDefinition/dashboard.mjs';
import useTranslation from '@/hooks/useTranslation';
import type { DashboardSource, DashboardSpec } from './dashboardModel';

export interface Choices {
    table: DashboardSource;
    spec: DashboardSpec;
    patch: (change: Partial<DashboardSpec>) => void;
}

type Item = { icon: LucideIcon; label: string };
interface Options<T extends string> {
    title: string;
    keys: readonly T[];
    choices: Record<T, Item>;
    selected?: T;
    onChange: (choice: T) => void;
}

function DisplayOptions<T extends string>({ title, keys, choices, selected, onChange }: Options<T>) {
    const group = useId();
    return (
        <fieldset>
            <legend>{title}</legend>
            <div className="studio-report-styles">
                {keys.map((key) => {
                    const { icon: Icon, label } = choices[key];
                    return (
                        <label key={key}>
                            <input type="radio" name={group} className="sr-only" checked={key === selected} onChange={() => onChange(key)} />
                            <Icon size={20} aria-hidden />
                            <span>{label}</span>
                        </label>
                    );
                })}
            </div>
        </fieldset>
    );
}

export function DashboardAppearance({ table, spec, patch }: Choices) {
    const charts = dashboardCharts(table.fields.find((f) => f.key === spec.groupBy));
    const selection = { heading: spec.heading ?? 'split', chart: spec.chart ?? charts[0], layout: spec.layout ?? 'split', framing: spec.framing ?? 'panels' };
    return <DashboardStyles spec={selection} charts={charts} patch={patch} />;
}

interface StyleProps extends Omit<Choices, 'table'> {
    charts: ReturnType<typeof dashboardCharts>;
}

export function DashboardStyles({ spec, charts, patch }: StyleProps) {
    const { t } = useTranslation();
    return (
        <>
            <DisplayOptions title={t('studio_workspace.dashboard_heading', 'Header')}
                keys={DASHBOARD_HEADINGS} selected={spec.heading} onChange={(heading) => patch({ heading })}
                choices={{
                    split: { label: t('studio_workspace.dashboard_simple', 'Simple'), icon: Heading1 },
                    banner: { label: t('studio_workspace.dashboard_banner', 'Banner'), icon: PanelTop },
                    spotlight: { label: t('studio_workspace.dashboard_spot', 'Bold'), icon: SquareStack },
                }} />
            <DisplayOptions title={t('studio_workspace.dashboard_frame', 'Background')}
                keys={DASHBOARD_FRAMES} selected={spec.framing} onChange={(framing) => patch({ framing })}
                choices={{
                    panels: { label: t('studio_workspace.dashboard_panels', 'Panels'), icon: PanelsTopLeft },
                    plain: { label: t('studio_workspace.dashboard_plain', 'Plain'), icon: StretchHorizontal },
                }} />
            {charts.length ? <>
                <DisplayOptions title={t('studio_workspace.dashboard_graph', 'Chart')}
                    keys={charts} selected={spec.chart} onChange={(chart) => patch({ chart })}
                    choices={{
                        bars: { label: t('studio_workspace.dashboard_bars', 'Bars'), icon: ChartBar },
                        columns: { label: t('studio_workspace.dashboard_cols', 'Columns'), icon: ChartColumn },
                        area: { label: t('studio_workspace.dashboard_area', 'Area'), icon: ChartArea },
                        line: { label: t('studio_workspace.dashboard_line', 'Line'), icon: ChartLine },
                    }} />
                <DisplayOptions title={t('studio_workspace.dashboard_layout', 'Chart and table')}
                    keys={DASHBOARD_LAYOUTS} selected={spec.layout} onChange={(layout) => patch({ layout })}
                    choices={{
                        split: { label: t('studio_workspace.dashboard_split', 'Side by side'), icon: Columns2 },
                        stacked: { label: t('studio_workspace.dashboard_stacked', 'Stacked'), icon: Rows2 },
                    }} />
            </> : <p className="text-sm text-[var(--ui-text-muted)]">
                {t('studio_workspace.dashboard_add_graph', 'Choose a breakdown under Data to add a chart.')}
            </p>}
        </>
    );
}
