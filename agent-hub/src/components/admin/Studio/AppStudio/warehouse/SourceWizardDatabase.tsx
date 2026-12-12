/**
 * The first step of "Add a source" for a database and for a source that is pushed to. A database:
 * the engine, the owner's saved connection (a PostgreSQL one is connected right here; its password
 * is sealed on the server and never shown again; Firebird uses the connection of Settings →
 * Connections), the table or view, and the columns to read. There is no query to type: the server
 * builds it, read only. A pushed source: an example of what the other system sends; the columns of
 * the table follow from it.
 */
import { useEffect, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import ConnectDatabase from './ConnectDatabase';
import { Button } from '@/ui/Button';
import { Checkbox, Select, TextField } from '@/ui/fields';
import type { DatabaseRelation, WarehouseApi } from '@/api/studioWarehouse';
import ManageConnections from './ManageConnections';
import Labeled from './Labeled';
import { refusalText } from './sourcesModel';
import type { DatabaseEngine, WizardState } from './sourceWizardModel';
import { useDatabaseBrowse, useDatabaseConnections } from './warehouseQueries';

type T = ReturnType<typeof useTranslation>['t'];
type Set = (fn: (s: WizardState) => WizardState) => void;
interface Props { api: WarehouseApi; appId: string; state: WizardState; set: Set; t: T }

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const NOTE = 'text-xs text-[var(--text-secondary)]';

/** A table or view as one line of a list: its schema, its name, and that it is a view. */
const relationText = (r: DatabaseRelation, t: T): string => `${r.schema ? `${r.schema}.` : ''}${r.name}${r.view ? t('studio_warehouse.db.view_suffix', ' (view)') : ''}`;

type Db = WizardState['database'];

export function DatabaseFields({ api, appId, state: s, set, t }: Props) {
    const conns = useDatabaseConnections(api, appId, true);
    const mine = (conns.data?.connections ?? []).filter((c) => c.engine === s.database.engine);
    const ready = s.database.engine === 'firebird' ? mine.length > 0 : !!s.database.connection;
    const setDb = (patch: Partial<Db>) => set((x) => ({ ...x, database: { ...x.database, ...patch } }));
    const engines: Array<[DatabaseEngine, string]> = [['postgres', t('studio_warehouse.db.engine.postgres', 'PostgreSQL')], ['firebird', t('studio_warehouse.db.engine.firebird', 'Firebird')]];
    return (
        <>
            <Labeled label={t('studio_warehouse.db.engine', 'Kind of database')}>{(id) => (
                <Select id={id} value={s.database.engine} onChange={(e) => setDb({ engine: e.target.value as DatabaseEngine, connection: '', server: '', schema: '', relation: '', columns: [] })}>
                    {engines.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
            )}</Labeled>
            {s.database.engine === 'postgres' ? (
                <>
                    <Labeled label={t('studio_warehouse.db.connection', 'Saved connection')}>{(id) => (
                        <Select id={id} value={s.database.connection} onChange={(e) => setDb({ connection: e.target.value, server: mine.find((c) => c.id === e.target.value)?.server ?? '', schema: '', relation: '', columns: [] })}>
                            <option value="">{t('studio_warehouse.wizard.choose', 'Choose…')}</option>
                            {mine.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                        </Select>
                    )}</Labeled>
                    <ConnectDatabase api={api} appId={appId} t={t} onSaved={(c) => setDb({ connection: c.id, server: c.server ?? '', schema: '', relation: '', columns: [] })} />
                </>
            ) : null}
            {s.database.engine === 'firebird' && <ManageConnections query={conns} />}
            {conns.isError && <p className={NOTE} role="alert">{refusalText(conns.error, t)}</p>}
            {s.database.engine === 'firebird' && conns.isSuccess && !mine.length
                ? <p className={NOTE} role="status">{t('studio_warehouse.db.firebird_missing', 'Add your Firebird database in Settings → Connections, then come back here.')}</p> : null}
            {ready ? <RelationFields key={s.database.engine + s.database.connection} api={api} appId={appId} db={s.database} setDb={setDb} t={t} /> : null}
            <p className={MUTED}>{t('studio_warehouse.db.read_only_note', 'The source only reads. Bee Flow builds the query itself from the table and columns you choose, and cannot change anything in your database.')}</p>
        </>
    );
}

/** What of the engine and the connection a browse needs. */
const browseOf = (db: Db): { engine: DatabaseEngine; connection?: string } => ({ engine: db.engine, ...(db.engine === 'postgres' ? { connection: db.connection } : {}) });

/** The table or view, then its columns. */
function RelationFields({ api, appId, db, setDb, t }: { api: WarehouseApi; appId: string; db: Db; setDb: (p: Partial<Db>) => void; t: T }) {
    const relations = useDatabaseBrowse(api, appId, browseOf(db));
    const list = relations.data?.relations ?? [];
    const [query, search] = useState('');
    const match = list.length > 10 ? query.trim().toLocaleLowerCase() : '';
    const at = list.findIndex((r) => r.name === db.relation && (r.schema ?? '') === db.schema);
    useEffect(() => {
        if (relations.isSuccess && db.relation && at < 0) setDb({ relation: '', schema: '', columns: [] });
    }, [relations.isSuccess, db.relation, at, setDb]);
    const filtered = list.map((r, index) => ({ index, name: relationText(r, t) }))
        .filter((r) => !match || r.index === at || r.name.toLocaleLowerCase().includes(match));
    return (
        <>
            {list.length > 10 && <TextField type="search" value={query} onChange={(e) => search(e.target.value)}
                aria-label={t('studio_workspace.relation_search', 'Find a schema, table or view')}
                placeholder={t('studio_workspace.relation_search', 'Find a schema, table or view')} />}
            <Labeled label={t('studio_warehouse.db.relation', 'Table or view')}>{(id) => (
                <Select id={id} value={at >= 0 ? String(at) : ''} disabled={relations.isPending}
                    onChange={(e) => { const r = e.target.value ? list[Number(e.target.value)] : undefined; setDb({ schema: r?.schema ?? '', relation: r?.name ?? '', columns: [] }); }}>
                    <option value="">{relations.isPending ? t('studio_warehouse.db.reading', 'Reading the list…') : t('studio_warehouse.wizard.choose', 'Choose…')}</option>
                    {filtered.map(({ index, name }) => <option key={index} value={String(index)}>{name}</option>)}
                </Select>
            )}</Labeled>
            {!!match && !filtered.length && <span className={NOTE} role="status">{t('studio_workspace.no_relation', 'No matching tables or views.')}</span>}
            {relations.isError ? <p className={NOTE} role="alert">{refusalText(relations.error, t)}</p> : null}
            {relations.isSuccess && !list.length ? <p className={NOTE} role="status">{t('studio_warehouse.db.no_relations', 'This connection shows no tables or views it may read.')}</p> : null}
            {at >= 0 ? <ColumnFields key={JSON.stringify([db.engine, db.connection, db.schema, db.relation])} api={api} appId={appId} db={db} setDb={setDb} t={t} /> : null}
        </>
    );
}

/** The columns of the chosen table or view: all kept at first, the owner unticks what is not needed. */
function ColumnFields({ api, appId, db, setDb, t }: { api: WarehouseApi; appId: string; db: Db; setDb: (p: Partial<Db>) => void; t: T }) {
    const columns = useDatabaseBrowse(api, appId, { ...browseOf(db), ...(db.engine === 'postgres' ? { schema: db.schema || 'public' } : {}), relation: db.relation });
    const all = columns.data?.columns ?? [];
    const names = all.map((c) => c.name);
    const initial = useRef(true);
    useEffect(() => {
        if (!columns.isSuccess) return;
        const offered = (columns.data?.columns ?? []).map((c) => c.name);
        // Preselect once per relation. A later refresh may remove missing columns but cannot
        // opt the owner into reading a newly added column, or undo Deselect shown.
        if (initial.current && offered.length && !db.columns.length) setDb({ columns: offered });
        else {
            const available = new Set(offered);
            const kept = db.columns.filter((name) => available.has(name));
            if (kept.length !== db.columns.length) setDb({ columns: kept });
        }
        initial.current = false;
    }, [columns.isSuccess, columns.data, db.columns, setDb]);
    const [query, search] = useState('');
    const match = query.trim().toLocaleLowerCase();
    const visible = all.filter((c) => c.name.toLocaleLowerCase().includes(match));
    const included = new Set(db.columns);
    const toggle = (items: string[], checked: boolean) => {
        const next = new Set(db.columns);
        for (const name of items) {
            if (checked) next.add(name);
            else next.delete(name);
        }
        setDb({ columns: names.filter((name) => next.has(name)) });
    };
    const choose = (checked: boolean) => toggle(visible.map((c) => c.name), checked);
    if (columns.isError) return <p className={NOTE} role="alert">{refusalText(columns.error, t)}</p>;
    if (!all.length) return null;
    return (
        <fieldset className="studio-database-columns">
            <legend className="mb-1 text-xs font-medium text-[var(--text-primary)]">{t('studio_warehouse.db.columns', 'Columns to read')}</legend>
            <div className="studio-database-tools">
                <TextField type="search" value={query} onChange={(e) => search(e.target.value)}
                    aria-label={t('studio_workspace.db_column_find', 'Find a column')} placeholder={t('studio_workspace.db_column_find', 'Find a column')} />
                <Button size="sm" variant="ghost" onClick={() => choose(true)} disabled={!visible.length}>
                    {t('studio_workspace.db_keep', 'Select shown')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => choose(false)} disabled={!visible.length}>
                    {t('studio_workspace.db_hide', 'Deselect shown')}
                </Button>
            </div>
            <div className="studio-database-list">
                {visible.map((c) => (
                    <label key={c.name} className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                        <Checkbox checked={included.has(c.name)} onChange={() => toggle([c.name], !included.has(c.name))} />
                        <span className="min-w-0 flex-1 truncate">{c.name}</span>
                        <span className={MUTED}>{c.type}</span>
                    </label>
                ))}
            </div>
            {!visible.length && <p className={NOTE}>{t('studio_workspace.no_column', 'No matching columns.')}</p>}
            <p className={NOTE} role="status">{t('studio_workspace.db_column_count', '{n} of {total} columns selected', { n: db.columns.length, total: all.length })}</p>
        </fieldset>
    );
}

/** A pushed source: an example of what the other system sends. */
export function PushFields({ state: s, set, t }: Omit<Props, 'api' | 'appId'>) {
    return (
        <>
            <Labeled label={t('studio_warehouse.push.sample', 'Example of what the other system sends (JSON)')}>{(id) => (
                <textarea id={id} value={s.push.sample} rows={8} spellCheck={false} placeholder={'{ "order_id": "A-1001", "status": "paid", "version": 3 }'}
                    className="min-w-0 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] p-2 font-mono text-xs text-[var(--ui-text)]"
                    onChange={(e) => { const sample = e.target.value; set((x) => ({ ...x, push: { ...x.push, sample } })); }} />
            )}</Labeled>
            <p className={MUTED}>{t('studio_warehouse.push.sample_note', 'Paste one example row. The columns of the table follow from it; anything else the other system sends is never stored. After you add the source you make its address and secret in its settings.')}</p>
        </>
    );
}
