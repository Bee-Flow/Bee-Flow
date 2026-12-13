import { useMemo, useState } from 'react';
import { ChartNoAxesCombined, CircleAlert, Eye, ShieldCheck } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { SegmentedControl } from '@/ui/SegmentedControl';
import Modal from '@/components/shared/Modal';
import type { AppDefinition } from '../inspector/appDefinition';
import SurfaceUi from '../runtime/SurfaceUi';
import AppDataScope from '../runtime/AppDataScope';
import AppRenderer from '../runtime/AppRenderer';
import { addDashboard, changeDashboard, dashboardLabels, defaultDashboard, type DashboardSource, type DashboardSpec } from './dashboardModel';
import DashboardInteractions from './DashboardInteractions';
import { DashboardData } from './DashboardData';
import { useFirstScreenDesign } from './FirstScreenDesign';
import { DashboardAppearance } from './DashboardAppearance';
import './dashboard.css';

interface Props {
    appId: string;
    table: DashboardSource;
    definition: AppDefinition;
    onClose: () => void;
    onCreate: (def: AppDefinition, screenId: string) => void;
}

type Generated = NonNullable<ReturnType<typeof addDashboard>>;

/** Use exactly the editor's sampled reads, without invoking actions or a builder turn. */
function ScreenSample({ appId, result, report }: { appId: string; result: Generated | null; report: boolean }) {
    const { t } = useTranslation();
    if (!result) return <p className="studio-report-wait" role="status"><CircleAlert size={18} aria-hidden />
        {report ? t('studio_workspace.report_require', 'Enter a screen name and select at least one measure.') : t('studio_workspace.dashboard_require', 'Enter a screen name and select at least one column.')}
    </p>;
    const { def, screenId } = result;
    return (
        <div className="studio-report-sample">
            <SurfaceUi key={appId}><AppDataScope appId={appId} definition={def} screenId={screenId} sample draft>
                {(dataState) => <AppRenderer definition={def} screenId={screenId} dataState={dataState} mode="edit" />}
            </AppDataScope></SurfaceUi>
        </div>
    );
}

interface EditorProps {
    appId?: string;
    definition: AppDefinition | null;
    disabled: boolean;
    onCreate: Props['onCreate'];
}

export function useDashboardEditor({ appId, definition, disabled, onCreate }: EditorProps) {
    const [table, show] = useState<DashboardSource | null>(null);
    const enabled = !!appId && !!definition && !disabled;
    const modal = enabled && table ? (
        <DashboardModal table={table} definition={definition} appId={appId}
            onClose={() => show(null)} onCreate={(def, id) => { show(null); onCreate(def, id); }} />
    ) : null;
    return { open: enabled ? show : undefined, modal };
}

function DashboardModal({ appId, definition, table, onClose, onCreate }: Props) {
    const { t } = useTranslation();
    const [page, changePage] = useState<'data' | 'filters' | 'display'>('data');
    const [name, rename] = useState(table.name.slice(0, 60));
    const [spec, setSpec] = useState(() => defaultDashboard(table));
    const choices = { table, spec, patch: (change: Partial<DashboardSpec>) => setSpec((old) => changeDashboard(table, old, change)) };
    const { preview, picker } = useFirstScreenDesign(definition);
    const result = useMemo(() => addDashboard(preview, table, name, {
        ...spec, labels: dashboardLabels(table, spec, t),
    }), [preview, table, name, spec, t]);
    return (
        <Modal open onClose={onClose} size="auto" className="max-w-[1320px]"
            title={t('studio_workspace.dashboard_title', 'Dashboard from {table}', { table: table.name })}
            footer={<div className="studio-report-footer">
                <p><ShieldCheck size={16} aria-hidden />{t('studio_workspace.dashboard_rights', 'Table permissions stay in effect. Check who can see this screen under Roles before publishing.')}</p>
                <Button variant="ghost" onClick={onClose}>{t('studio_workspace.dashboard_cancel', 'Cancel')}</Button>
                <Button variant="primary" icon={ChartNoAxesCombined} disabled={!result}
                    onClick={() => { if (result) onCreate(result.def, result.screenId); }}>
                    {t('studio_workspace.dashboard_create', 'Add to app')}
                </Button>
            </div>}>
            <div className="studio-report-layout">
                <div className="studio-report-controls">
                    <SegmentedControl label={t('studio_workspace.dashboard_settings', 'Dashboard settings')}
                        value={page} onChange={changePage} className="w-full [&>button]:grow [&>button]:px-2 [&>button]:text-xs"
                        options={[
                            { id: 'data', label: t('studio_workspace.dashboard_data', 'Data') },
                            { id: 'filters', label: t('studio_workspace.dashboard_filters', 'Filters') },
                            { id: 'display', label: t('studio_workspace.dashboard_style', 'Appearance') },
                        ]} />
                    {page === 'data' && <DashboardData {...choices} name={name} rename={rename} />}
                    {page === 'filters' && <DashboardInteractions {...choices} />}
                    {page === 'display' && <>{picker}<DashboardAppearance {...choices} /></>}
                </div>
                <section className="studio-report-right">
                    <h3><Eye size={16} aria-hidden />{t('studio_workspace.dashboard_preview', 'Preview with your data')}</h3>
                    <ScreenSample appId={appId} result={result} report={!!spec.measures} />
                    <p>{spec.measures ? t('studio_workspace.report_hint', 'The cards show totals. The chart and table show the top 10 groups or up to 120 recent months. In Preview, select a group in the chart to filter the report.') : t('studio_workspace.dashboard_hint', 'The table shows a sample. Its search box filters the grid only. You can edit each component after adding the screen.')}</p>
                </section>
            </div>
        </Modal>
    );
}
