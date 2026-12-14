import { useState } from 'react';
import { ChartScatter, ChartSpline, CircleAlert, Database, LoaderCircle, PanelTopOpen, Play, ScanSearch, ShieldCheck, Waypoints } from 'lucide-react';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import useTranslation from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import useAppTables, { type AppTable } from '../bi/useAppTables';
import AnalysisFields from './AnalysisFields';
import AnalysisResult from './AnalysisResult';
import { RowFilter } from './Inputs';
import Guide from './Guide';
import { defaultsFor, isScalar, kinds, taskOf, type Analysis, type Kind, type Preview, type Task } from './config';
import { insertAnalysis } from './insertAnalysis';
import { usePreview } from './usePreview';
import './workspace.css';

interface Props {
    appId: string;
    definition: AppDefinition | null;
    screenId: string | null;
    disabled: boolean;
    onInsert: (definition: AppDefinition, nodeId: string) => void;
    onTables: () => void;
}

const icons = { forecast: ChartSpline, predict: ChartScatter, detect_anomalies: ScanSearch, optimize: Waypoints };

function Methods({ active, choose }: { active: Kind; choose: (kind: Kind) => void }) {
    const { t } = useTranslation();
    return <div className="sa-methods" role="group" aria-label={t('studio_analysis.type')}>
        {kinds.map((kind) => {
            const Icon = icons[kind];
            return <button type="button" key={kind} aria-pressed={kind === active} onClick={() => choose(kind)}>
                <Icon size={20} aria-hidden />{t('studio_analysis.' + kind)}
            </button>;
        })}
    </div>;
}

function Insert({ request, title, view }: { request: Preview; title: string; view: Props }) {
    const { t } = useTranslation();
    const [failed, setFailed] = useState(false);
    const screen = view.definition?.screens?.find((s) => s.id === view.screenId);
    if (!screen || !view.definition) return <p>{t('studio_analysis.select_screen')}</p>;
    const insert = () => {
        if (view.disabled || !view.definition) return;
        const added = insertAnalysis(view.definition, screen.id, request, title, t('studio_analysis.run_' + taskOf(request.analysis)));
        if (!added) setFailed(true);
        else view.onInsert(added.definition, added.nodeId);
    };
    return <div className="sa-insert">
        <div>
            <strong>{t('studio_analysis.on_screen', { name: screen.name || screen.id })}</strong>
            <p>{t('studio_analysis.settings_only')}</p>
            {failed && <p role="alert">{t('studio_analysis.insert_failed')}</p>}
        </div>
        <button type="button" className="sa-primary" onClick={insert} disabled={view.disabled}>
            <PanelTopOpen size={16} aria-hidden />{t('studio_analysis.add')}
        </button>
    </div>;
}

interface WorkProps {
    view: Props;
    table: AppTable;
    tables: AppTable[];
    task: Task;
    chooseTask: (task: Task) => void;
    chooseTable: (id: string) => void;
}

function Workbench({ view, table, tables, task, chooseTask, chooseTable }: WorkProps) {
    const { t } = useTranslation();
    const fields = (table.fields ?? []).filter(isScalar);
    const [drafts, setDrafts] = useState<Partial<Record<Task, Analysis>>>({});
    const [where, setWhere] = useState<Preview['where']>();
    const preview = usePreview(view.appId);
    const value = drafts[task] ?? defaultsFor(task, fields);
    const request = { tableId: table.id, analysis: value, where };
    const title = t('studio_analysis.' + task) + ' · ' + (table.name || table.key);
    const changeTask = (next: Task) => {
        if (task === next) return;
        preview.clear();
        chooseTask(next);
    };
    const change = (a: Analysis) => {
        preview.clear();
        const key = taskOf(a);
        if (task === key) setDrafts({ ...drafts, [key]: a });
        else chooseTask(key);
    };
    return <>
        <Methods active={value.kind} choose={(kind) => changeTask(kind === 'optimize' ? (value.kind === 'optimize' ? task : 'budget') : kind)} />
        <div className="sa-layout">
            <form className="sa-form" onSubmit={(e) => { e.preventDefault(); void preview.run(request); }}>
                <label>{t('studio_analysis.source')}
                    <select value={table.id} onChange={(e) => chooseTable(e.target.value)}>
                        {tables.map((item) => <option key={item.id} value={item.id}>{item.name || item.key}</option>)}
                    </select>
                </label>
                {fields.length ? <>
                    <RowFilter fields={fields} where={where} onChange={(filter) => { preview.clear(); setWhere(filter); }} />
                    <div className="sa-rule" />
                    <AnalysisFields fields={fields} value={value} onChange={change} />
                    <button className="sa-primary" type="submit" disabled={preview.busy}>
                        {preview.busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden /> : <Play size={15} aria-hidden />}
                        {preview.busy ? t('studio_analysis.busy') : preview.result ? t('studio_analysis.refresh') : t('studio_analysis.preview')}
                    </button>
                    {preview.problem && <p role="alert"><CircleAlert size={16} aria-hidden />{t('studio_analysis.' + preview.problem)}</p>}
                    <p>{t('studio_analysis.max_rows')}</p>
                </> : <p>{t('studio_analysis.more_columns')}</p>}
            </form>
            <div className="sa-output" aria-busy={!!preview.busy}>
                <span role="status" className="sr-only">{preview.result && t('studio_analysis.result_ready')}</span>
                {preview.result ? <>
                    <Insert request={request} title={title} view={view} />
                    <AnalysisResult label={title} value={preview.result} />
                </> : <Guide task={task} />}
            </div>
        </div>
    </>;
}

export default function AnalysisView(view: Props) {
    const { t } = useTranslation();
    const { client } = useOptionalQueryClient();
    const q = useAppTables(view.appId, client);
    const [id, chooseTable] = useState('');
    const [task, chooseTask] = useState<Task>('forecast');
    const tables = q.tables.filter((table) => table.layer !== 'raw');
    const table = tables.find((item) => item.id === id) || tables[0];
    const key = JSON.stringify([table?.id, table?.fields?.map((field) => [field.key, field.type])]);
    return <div className="sa-workspace">
        <div className="sa-heading">
            <h2>{t('studio_analysis.heading')}</h2>
            <span><ShieldCheck size={16} aria-hidden />{t('studio_analysis.local')}</span>
        </div>
        {q.isLoading ? <p role="status">{t('studio_analysis.waiting')}</p>
            : q.isError ? <div className="sa-empty">
                <p role="alert">{t('studio_analysis.tables_error')}</p>
                <button className="sa-link" onClick={() => void q.refetch()}>{t('studio_analysis.try_again')}</button>
            </div>
                : !table ? <div className="sa-empty">
                    <Database size={26} aria-hidden />
                    <h3>{t('studio_analysis.no_tables')}</h3>
                    <p>{t('studio_analysis.table_hint')}</p>
                    <button className="sa-primary" onClick={view.onTables}>{t('studio_analysis.tables')}</button>
                </div> : <Workbench key={key} view={view} tables={tables} table={table} chooseTable={chooseTable} task={task} chooseTask={chooseTask} />}
        <p className="sa-rights">{t('studio_analysis.rights')}</p>
    </div>;
}
