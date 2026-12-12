import type { DashboardSource } from '../../creation/dashboardModel';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, CirclePlus, Database, List, Network, Plus, Search, ShieldCheck, TableProperties, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { useMayDo } from '../../collab/buildRights';
import { useEditorChrome } from '../../editor/EditorChromeContext';
import type { DesignerTarget } from '../../tables/TablesManager';
import ConnectionLibrary, { AppChoices } from '../ConnectionLibrary';
import type { SourceKind } from '../sourceWizardModel';
import { refusalText } from '../sourcesModel';
import { useModelActions, type ModelInputs } from './ModelActions';
import TablesCanvas from './TablesCanvas';
import { nextStepOf, visibleMap } from './tablesMapModel';
import type { NextStep, TableCard, TablesMap } from './tablesMapModel';

type T = ReturnType<typeof useTranslation>['t'];
interface HomeProps extends ModelInputs {
    owner: boolean; flow: boolean;
    onToggleFlow: () => void; onList: () => void;
    onOpen: (card: TableCard) => void;
    onAddData: (kind: SourceKind) => void;
    onDesigner: (id: string | null, target?: DesignerTarget) => void;
    onActivity?: (tableId: string | null) => void;
    onMakeModel: (id: string) => void;
    onAccess?: () => void;
    onEdit?: () => void;
    onDashboard?: (source: DashboardSource) => void;
}

function Toolbar({ p, map, onLibrary, children }: { p: HomeProps; map: TablesMap; onLibrary: () => void; children: ReactNode }) {
    const { t } = useTranslation();
    // A held source also marks its raw table. Count the decision just once.
    const waiting = map.cards.filter((card) => card.kind !== 'raw' && (card.status === 'waiting' || card.status === 'failed')).length;
    return (
        <div className="studio-home-header">
            <div className="studio-command">
                <div className="mr-auto">
                    <h2>{t('studio_workspace.model', 'Data model')}</h2>
                    <p>{t('studio_workspace.model_note', 'Open a table to edit it. Select its details to explore fields and relationships.')}</p>
                </div>
                {p.onActivity ? <Button size="sm" icon={Activity} variant="ghost" onClick={() => p.onActivity?.(null)} data-testid="open-activity">
                    {waiting ? t('studio_activity.needs_you', 'Needs you {count}', { count: waiting }) : t('studio_activity.open', 'Activity')}
                </Button> : null}
                {p.onAccess ? <Button size="sm" variant="ghost" icon={ShieldCheck} onClick={p.onAccess} data-testid="open-access">{t('studio_privacy.door.open', 'Access and privacy')}</Button> : null}
                <Button icon={Plus} variant="primary" disabled={p.disabled} onClick={onLibrary}>{t('studio_table.map.add_data', 'Add data')}</Button>
            </div>
            {map.cards.length ? <div className="studio-command">
                <Button size="sm" icon={TableProperties} onClick={() => p.onDesigner(null)}>{t('app_studio.views.open_table_designer', 'Open the table designer')}</Button>
                {map.cards.some((c) => c.kind === 'app') ? <Button size="sm" icon={Network} onClick={() => p.onDesigner(null, 'relations')}>
                    {t('studio_apps_tables.manager.tab_relationships', 'Relationships')}
                </Button> : null}
                {children}
            </div> : null}
        </div>
    );
}

function ViewControls({ p, search, setSearch }: { p: HomeProps; search: string; setSearch: (q: string) => void }) {
    const { t } = useTranslation();
    const label = t('studio_workspace.search', 'Find a table or field');
    return (
        <div className="studio-view-controls">
            <label className="studio-search">
                <Search size={16} aria-hidden />
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={label} placeholder={label} />
            </label>
            {p.owner ? <Button size="sm" icon={Database} variant="ghost" aria-pressed={p.flow} onClick={p.onToggleFlow}
                title={t('studio_table.map.flow_hint', 'Press F to show or fold away the sources and the loaded data.')}>
                {t('studio_table.map.flow', 'Sources and loaded data')} <kbd>F</kbd>
            </Button> : null}
            <Button size="sm" variant="ghost" icon={List} onClick={p.onList}>{t('studio_table.map.as_list', 'As list')} <kbd>L</kbd></Button>
        </div>
    );
}

function suggested(step: NextStep, p: HomeProps, create?: (id: string) => void) {
    if (step.kind === 'model_from_raw' && create) return create(step.card.id);
    if (step.kind === 'make_model') return p.onMakeModel(step.card.id);
    if (step.kind === 'link' && step.card.kind === 'app') return p.onDesigner(step.card.id, 'relations');
    if ((step.kind === 'waiting' || step.kind === 'failed') && p.onActivity && step.card.kind !== 'app') return p.onActivity(step.card.id);
    return p.onOpen(step.card);
}

function useLibrary(p: HomeProps) {
    const [open, show] = useState(false);
    const ask = useEditorChrome()?.askAi;
    const mayManage = useMayDo('sources');
    const { t } = useTranslation();
    const actions = {
        warehouse: p.owner,
        disabled: p.disabled,
        onAdd: (kind: SourceKind) => { show(false); p.onAddData(kind); },
        onTable: () => { show(false); p.onDesigner(null, 'new'); },
        onConnect: mayManage ? () => { show(false); p.onDesigner(null, 'connectors'); } : undefined,
        onExample: mayManage && ask ? () => {
            show(false);
            ask(t('studio_table.map.empty.example_prompt', 'Make a few example tables for this app, linked where they belong, with some example rows in each.'));
        } : undefined,
    };
    return { actions, launch: () => show(true), modal: open ? <ConnectionLibrary {...actions} onClose={() => show(false)} /> : null };
}

export default function TablesHome(p: HomeProps) {
    const { t } = useTranslation();
    const { read, flow } = p;
    const [dismissed, dismiss] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    const model = useModelActions(p);
    const library = useLibrary(p);
    if (read.error) return <p className="p-4 text-sm" role="alert">{refusalText(read.error, t)}</p>;
    if (!read.map) return <p className="p-4 text-sm" role="status">{t('studio_table.map.loading', 'Loading the tables…')}</p>;
    const shown = visibleMap(read.map, flow);
    const next = nextStepOf(read.map);
    const key = next ? next.card.id + next.kind : null;
    return (
        <section className="studio-data-home" data-testid="tables-tab" aria-label={t('studio_table.map.aria', 'Tables of this app')}>
            <Toolbar p={p} map={read.map} onLibrary={library.launch}>{model.actions}</Toolbar>
            {next && key !== dismissed ? <NextLine step={next} t={t} onDismiss={() => dismiss(key)} onDo={() => suggested(next, p, model.create)} /> : null}
            {!read.map.cards.length ? (
                <section className="studio-empty studio-library" data-testid="tables-empty">
                    <span className="studio-data-glyph"><CirclePlus size={22} aria-hidden /></span>
                    <h3>{t('studio_table.map.empty.title', 'This app has no tables yet')}</h3>
                    <p>{t('studio_workspace.start_note', 'Choose how to start. You can combine tables and add more data later.')}</p>
                    <AppChoices {...library.actions} onBrowse={library.launch} />
                </section>
            ) : (
                <div className="studio-model-frame">
                    <ViewControls p={p} search={search} setSearch={setSearch} />
                    {shown.cards.length ? <TablesCanvas map={shown} search={search} onOpen={p.onOpen} onActivity={p.onActivity}
                        onDesigner={p.onDesigner} onCreate={model.create} onEdit={p.disabled ? undefined : p.onEdit} onDashboard={p.onDashboard} onReset={() => setSearch('')} /> :
                        <p className="p-4 text-sm">{t('studio_table.map.folded', 'So far there are only sources and loaded data. Press F to show them, or make a model table from the loaded data.')}</p>}
                </div>
            )}
            {model.dialog}
            {library.modal}
        </section>
    );
}
function nextText(step: NextStep, t: T): [string, string] {
    const name = { name: step.card.name };
    if (step.kind === 'waiting') return [t('studio_table.map.next.waiting', '{name} is waiting for you.', name), t('studio_table.map.next.open', 'Open')];
    if (step.kind === 'failed') return [t('studio_table.map.next.failed', '{name} could not be refreshed.', name), t('studio_table.map.next.open', 'Open')];
    if (step.kind === 'make_model') return [t('studio_model.next', '{name} repeats the same things on many rows.', name), t('studio_model.open', 'Make this a model')];
    if (step.kind === 'model_from_raw') return [t('studio_table.map.next.model_from_raw', '{name} is loaded, but no model table is made from it yet.', name), t('studio_table.map.next.model_from_raw_do', 'Make a model table from this')];
    return [t('studio_table.map.next.link', '{name} is not linked to another table yet.', name), t('studio_table.map.next.open', 'Open')];
}

function NextLine({ step, t, onDo, onDismiss }: { step: NextStep; t: T; onDo: () => void; onDismiss: () => void }) {
    const [text, action] = nextText(step, t);
    return (
        <div className="studio-next" data-testid="next-step" role="status">
            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_table.map.next.title', 'Next step')}</span>
            <span className="min-w-0 flex-1 text-sm text-[var(--text-primary)]">{text}</span>
            <Button size="sm" onClick={onDo}>{action}</Button>
            <Button size="sm" variant="ghost" aria-label={t('studio_table.map.next.dismiss_aria', 'Close the next step')} onClick={onDismiss}>{<X size={15} aria-hidden />}</Button>
        </div>
    );
}
