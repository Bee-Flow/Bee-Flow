import { useMemo, useState } from 'react';
import { ChartNoAxesCombined, CircleAlert, Database, Eye, PanelsTopLeft, ShieldCheck } from 'lucide-react';
import { DASHBOARD_COLUMNS, canDisplay, canGroup, canSum } from '@shared/appDefinition/dashboard.mjs';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { Select, TextField } from '@/ui/fields';
import Modal from '@/components/shared/Modal';
import { COMMON_CURRENCIES } from '../tables/fieldDisplay';
import { FieldIcon } from '../tables/FieldIcon';
import type { AppDefinition } from '../inspector/appDefinition';
import AppDataScope from '../runtime/AppDataScope';
import AppRenderer from '../runtime/AppRenderer';
import { addDashboard, dashboardLabels, defaultDashboard, type DashboardSource, type DashboardSpec } from './dashboardModel';
import { DashboardAppearance, type Choices } from './DashboardAppearance';
import './dashboard.css';

interface Props {
    appId: string;
    table: DashboardSource;
    definition: AppDefinition;
    onClose: () => void;
    onCreate: (def: AppDefinition, screenId: string) => void;
}

const currencies = [...new Set<string>([...COMMON_CURRENCIES, ...(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [])])];

function DataChoices({ table, spec, patch }: Choices) {
    const { t } = useTranslation();
    const numbers = table.fields.filter(canSum);
    const groups = table.fields.filter(canGroup);
    return (
        <>
            <label>{t('studio_workspace.dashboard_value', 'Summarise')}
                <Select value={spec.value || ''} onChange={(e) => patch({ value: e.target.value, currency: undefined })}>
                    <option value="">{t('studio_workspace.dashboard_rows', 'Record count only')}</option>
                    {numbers.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                </Select>
            </label>
            {!!spec.value && <label>{t('studio_workspace.display_number', 'Show as')}
                <Select value={spec.currency || ''} onChange={(e) => patch({ currency: e.target.value || undefined })}>
                    <option value="">{t('studio_workspace.number', 'Number')}</option>
                    {currencies.map((code) => <option key={code} value={code}>{code}</option>)}
                </Select>
            </label>}
            <label>{t('studio_workspace.dashboard_group', 'Break down by')}
                <Select value={spec.groupBy || ''} onChange={(e) => patch({ groupBy: e.target.value, chart: undefined })}>
                    <option value="">{t('studio_workspace.dashboard_no_chart', 'Skip the chart')}</option>
                    {groups.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                </Select>
            </label>
        </>
    );
}

function GridChoices({ table, spec, patch }: Choices) {
    const { t } = useTranslation();
    const fields = table.fields.filter(canDisplay);
    const selected = new Set(spec.columns);
    const toggle = (key: string) => {
        if (selected.has(key)) selected.delete(key);
        else selected.add(key);
        patch({ columns: fields.filter((f) => selected.has(f.key)).map((f) => f.key) });
    };
    return (
        <fieldset>
            <legend>{t('studio_workspace.dashboard_fields', 'Table columns')} <span>{selected.size} / {DASHBOARD_COLUMNS}</span></legend>
            <div className="studio-report-fields">
                {fields.map((f) => <label key={f.key}>
                    <input type="checkbox" checked={selected.has(f.key)} onChange={() => toggle(f.key)}
                        disabled={!selected.has(f.key) && selected.size >= DASHBOARD_COLUMNS} />
                    <FieldIcon size={14} type={f.type} />
                    <span className="truncate">{f.name || f.key}</span>
                </label>)}
            </div>
        </fieldset>
    );
}

type Generated = NonNullable<ReturnType<typeof addDashboard>>;

/** Use exactly the editor's sampled reads, without invoking actions or a builder turn. */
function ScreenSample({ appId, result }: { appId: string; result: Generated | null }) {
    const { t } = useTranslation();
    if (!result) return <p className="studio-report-wait" role="status"><CircleAlert size={18} aria-hidden />
        {t('studio_workspace.dashboard_require', 'Enter a screen name and select at least one column.')}
    </p>;
    const { def, screenId } = result;
    return (
        <div className="studio-report-sample">
            <AppDataScope appId={appId} definition={def} screenId={screenId} sample draft>
                {(dataState) => <AppRenderer definition={def} screenId={screenId} dataState={dataState} mode="edit" />}
            </AppDataScope>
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

export default function DashboardModal({ appId, definition, table, onClose, onCreate }: Props) {
    const { t } = useTranslation();
    const [page, changePage] = useState<'data' | 'display'>('data');
    const [name, rename] = useState(table.name.slice(0, 60));
    const [spec, setSpec] = useState(() => defaultDashboard(table));
    const choices = { table, spec, patch: (change: Partial<DashboardSpec>) => setSpec((old) => ({ ...old, ...change })) };
    const result = useMemo(() => addDashboard(definition, table, name, {
        ...spec, labels: dashboardLabels(table, spec, t),
    }), [definition, table, name, spec, t]);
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
                        value={page} onChange={changePage} className="w-full [&>button]:flex-1"
                        options={[
                            { id: 'data', label: t('studio_workspace.dashboard_data', 'Data'), icon: Database },
                            { id: 'display', label: t('studio_workspace.dashboard_style', 'Appearance'), icon: PanelsTopLeft },
                        ]} />
                    {page === 'display' ? <DashboardAppearance {...choices} /> : <>
                        <label>{t('studio_workspace.dashboard_name', 'Screen name')}
                            <TextField value={name} onChange={(e) => rename(e.target.value)} maxLength={60} />
                        </label>
                        <DataChoices {...choices} />
                        <GridChoices {...choices} />
                    </>}
                </div>
                <section className="studio-report-right">
                    <h3><Eye size={16} aria-hidden />{t('studio_workspace.dashboard_preview', 'Preview with your data')}</h3>
                    <ScreenSample appId={appId} result={result} />
                    <p>{t('studio_workspace.dashboard_hint', 'The table shows a sample. Its search box filters the grid only. You can edit each component after adding the screen.')}</p>
                </section>
            </div>
        </Modal>
    );
}
