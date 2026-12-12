import { ChartNoAxesCombined } from 'lucide-react';
import { dashboardMetrics } from '@shared/appDefinition/dashboard.mjs';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { DashboardSource } from '../creation/dashboardModel';
import { measurableTables } from './measureEdit';
import type { MeasureModel, measuresByTable } from './measuresModel';

interface ReportProps {
    group: ReturnType<typeof measuresByTable>[number];
    model?: MeasureModel | null;
    onDashboard?: (source: DashboardSource) => void;
}

/** Start with the visible measures of this table. Never copy their answers into a screen. */
export default function MeasureReport({ group, model, onDashboard }: ReportProps) {
    const { t } = useTranslation();
    if (!group.table || !onDashboard) return null;
    const table = measurableTables(model).find((candidate) => candidate.key === group.table || candidate.id === group.table);
    if (!table?.id) return null;
    const metrics = dashboardMetrics(table, group.measures);
    if (!metrics.length) return null;
    const fields = (table.fields ?? []).flatMap(({ key, name, type, computed }) => key && type ? [{ key, name, type, computed }] : []);
    const source = { id: table.id, name: group.label || group.table, fields, metrics };
    return (
        <Button size="sm" icon={ChartNoAxesCombined}
            aria-label={t('studio_workspace.report_for', 'Create report for {table}', { table: source.name })}
            onClick={() => onDashboard(source)}>
            {t('studio_workspace.report_make', 'Create report')}
        </Button>
    );
}
