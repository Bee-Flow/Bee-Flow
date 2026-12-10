import { useMemo, useState } from 'react';
import { useStudioAppList, useStudioAppTables } from '@/api/queries/agentAppTables';
import Modal from '@/components/shared/Modal';
import { appTableGrantsOf, setAppTableGrants } from './appTableGrants';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * The picker behind "+ App table" on the Knowledge card: which App Studio tables the agent may
 * read with `datatable_query` (`config.tools.appTables`).
 *
 * The lists are the editor's own: the apps they may open and the tables their role there may
 * read (no route of its own). What the agent then reads is decided again on every call, as the
 * person asking (server/appStudio/tableLookupTarget.mts), so the description says so.
 *
 * Ticks only change local state; "Apply" hands one new tools config to `onCommit`.
 */
export interface AppTablesPickerProps {
    t: TranslateFn;
    ro?: boolean;
    toolsConfig: unknown;
    onCommit: (next: Record<string, unknown>) => void;
    onClose: () => void;
}

type Picks = Map<string, Set<string>>;

function initialPicks(toolsConfig: unknown): Picks {
    const out: Picks = new Map();
    for (const g of appTableGrantsOf(toolsConfig).grants) {
        if (!out.has(g.appId)) out.set(g.appId, new Set());
        out.get(g.appId)?.add(g.tableId);
    }
    return out;
}

const rowClass = 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]';

function Notice({ testId, children }: { testId: string; children: React.ReactNode }) {
    return <p data-testid={testId} className="px-2 py-1.5 text-sm text-[var(--text-secondary)]">{children}</p>;
}

function AppList({ t, appId, onPick }: { t: TranslateFn; appId: string | null; onPick: (id: string) => void }) {
    const apps = useStudioAppList(true);
    if (apps.isLoading) return <Notice testId="agent-app-tables-loading">{t('agent_app_tables.loading', 'Loading…')}</Notice>;
    if (apps.isError) return <Notice testId="agent-app-tables-apps-unreadable">{t('agent_app_tables.apps_unreadable', 'Could not load your apps.')}</Notice>;
    if (!apps.data?.length) return <Notice testId="agent-app-tables-no-apps">{t('agent_app_tables.no_apps', 'There are no apps you can open.')}</Notice>;
    return (
        <ul className="flex flex-col gap-0.5">
            {apps.data.map(app => (
                <li key={app.id}>
                    <button
                        type="button"
                        data-testid="agent-app-tables-app"
                        aria-pressed={app.id === appId}
                        onClick={() => onPick(app.id)}
                        className={`${rowClass} ${app.id === appId ? 'font-semibold' : ''}`}
                    >
                        {app.name}
                    </button>
                </li>
            ))}
        </ul>
    );
}

function TableList({ t, ro, appId, picked, onToggle }: { t: TranslateFn; ro: boolean; appId: string | null; picked: Set<string>; onToggle: (tableId: string) => void }) {
    const tables = useStudioAppTables(appId);
    if (!appId) return <Notice testId="agent-app-tables-pick-app">{t('agent_app_tables.pick_app', 'Choose an app to see its tables.')}</Notice>;
    if (tables.isLoading) return <Notice testId="agent-app-tables-loading">{t('agent_app_tables.loading', 'Loading…')}</Notice>;
    if (tables.isError) return <Notice testId="agent-app-tables-tables-unreadable">{t('agent_app_tables.tables_unreadable', 'Could not load the tables of this app.')}</Notice>;
    if (!tables.data?.length) return <Notice testId="agent-app-tables-no-tables">{t('agent_app_tables.no_tables', 'This app has no tables you can read.')}</Notice>;
    return (
        <ul className="flex flex-col gap-0.5">
            {tables.data.map(table => (
                <li key={table.id}>
                    <label className={rowClass}>
                        <input
                            type="checkbox"
                            data-testid="agent-app-tables-table"
                            disabled={ro}
                            checked={picked.has(table.id)}
                            onChange={() => onToggle(table.id)}
                        />
                        {table.name}
                    </label>
                </li>
            ))}
        </ul>
    );
}

export default function AppTablesPicker({ t, ro = false, toolsConfig, onCommit, onClose }: AppTablesPickerProps) {
    const initial = useMemo(() => initialPicks(toolsConfig), [toolsConfig]);
    const [picks, setPicks] = useState<Picks>(initial);
    const [touched, setTouched] = useState<Set<string>>(new Set());
    const [appId, setAppId] = useState<string | null>(null);

    const toggle = (tableId: string) => {
        if (!appId) return;
        setPicks(prev => {
            const next = new Map(prev);
            const set = new Set(next.get(appId) || []);
            if (set.has(tableId)) set.delete(tableId); else set.add(tableId);
            next.set(appId, set);
            return next;
        });
        setTouched(prev => new Set(prev).add(appId));
    };

    const apply = () => {
        let next: Record<string, unknown> = (toolsConfig && typeof toolsConfig === 'object' ? toolsConfig : {}) as Record<string, unknown>;
        for (const id of touched) next = setAppTableGrants(next, id, [...(picks.get(id) || [])]);
        onCommit(next);
        onClose();
    };

    return (
        <Modal
            open
            onClose={onClose}
            size="lg"
            placement="right"
            title={t('agent_app_tables.title', 'App tables the agent may read')}
            description={t('agent_app_tables.description', 'The agent looks rows up in these tables while it answers. It reads them as the person asking: only someone who may open the app gets rows, and only the rows their role there may see.')}
            data-testid="agent-app-tables-picker"
            footer={(
                <div className="flex items-center justify-end gap-2">
                    <button type="button" onClick={onClose} className="rounded-md px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
                        {t('agent_app_tables.cancel', 'Cancel')}
                    </button>
                    {!ro && (
                        <button
                            type="button"
                            data-testid="agent-app-tables-apply"
                            disabled={touched.size === 0}
                            onClick={apply}
                            className="rounded-md border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] disabled:opacity-50"
                        >
                            {t('agent_app_tables.apply', 'Apply')}
                        </button>
                    )}
                </div>
            )}
        >
            <div className="grid grid-cols-2 gap-4">
                <section>
                    <h3 className="mb-1 px-2 text-xs font-semibold text-[var(--text-secondary)]">{t('agent_app_tables.apps', 'Apps')}</h3>
                    <AppList t={t} appId={appId} onPick={setAppId} />
                </section>
                <section>
                    <h3 className="mb-1 px-2 text-xs font-semibold text-[var(--text-secondary)]">{t('agent_app_tables.tables', 'Tables')}</h3>
                    <TableList t={t} ro={ro} appId={appId} picked={picks.get(appId || '') || new Set()} onToggle={toggle} />
                </section>
            </div>
        </Modal>
    );
}
