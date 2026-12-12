/**
 * The first step of "Add a source" for a database and for a source that is pushed to. A database:
 * the engine, the owner's saved connection (a PostgreSQL one is connected right here; its password
 * is sealed on the server and never shown again; Firebird uses the connection of Settings →
 * Connections), the table or view, and the columns to read. There is no query to type: the server
 * builds it, read only. A pushed source: an example of what the other system sends; the columns of
 * the table follow from it.
 */
import { useEffect, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { Checkbox, Select, TextField } from '@/ui/fields';
import type { DatabaseRelation, NewDatabaseConnection, WarehouseApi } from '@/api/studioWarehouse';
import Labeled from './Labeled';
import { refusalText } from './sourcesModel';
import type { DatabaseEngine, WizardState } from './sourceWizardModel';
import { useDatabaseBrowse, useDatabaseConnections, useWarehouseChange } from './warehouseQueries';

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
            {s.database.engine === 'firebird' && conns.isSuccess && !mine.length
                ? <p className={NOTE} role="status">{t('studio_warehouse.db.firebird_missing', 'Add your Firebird database in Settings → Connections, then come back here.')}</p> : null}
            {ready ? <RelationFields api={api} appId={appId} db={s.database} setDb={setDb} t={t} /> : null}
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
    const at = list.findIndex((r) => r.name === db.relation && (r.schema ?? '') === db.schema);
    return (
        <>
            <Labeled label={t('studio_warehouse.db.relation', 'Table or view')}>{(id) => (
                <Select id={id} value={at >= 0 ? String(at) : ''} disabled={relations.isPending}
                    onChange={(e) => { const r = e.target.value ? list[Number(e.target.value)] : undefined; setDb({ schema: r?.schema ?? '', relation: r?.name ?? '', columns: [] }); }}>
                    <option value="">{relations.isPending ? t('studio_warehouse.db.reading', 'Reading the list…') : t('studio_warehouse.wizard.choose', 'Choose…')}</option>
                    {list.map((r, i) => <option key={`${r.schema ?? ''}.${r.name}`} value={String(i)}>{relationText(r, t)}</option>)}
                </Select>
            )}</Labeled>
            {relations.isError ? <p className={NOTE} role="alert">{refusalText(relations.error, t)}</p> : null}
            {relations.isSuccess && !list.length ? <p className={NOTE} role="status">{t('studio_warehouse.db.no_relations', 'This connection shows no tables or views it may read.')}</p> : null}
            {db.relation ? <ColumnFields key={JSON.stringify([db.engine, db.connection, db.schema, db.relation])} api={api} appId={appId} db={db} setDb={setDb} t={t} /> : null}
        </>
    );
}

/** The columns of the chosen table or view: all kept at first, the owner unticks what is not needed. */
function ColumnFields({ api, appId, db, setDb, t }: { api: WarehouseApi; appId: string; db: Db; setDb: (p: Partial<Db>) => void; t: T }) {
    const columns = useDatabaseBrowse(api, appId, { ...browseOf(db), ...(db.engine === 'postgres' ? { schema: db.schema || 'public' } : {}), relation: db.relation });
    const all = columns.data?.columns ?? [];
    const names = all.map((c) => c.name);
    const namesKey = names.join('\u0000');
    useEffect(() => {
        if (names.length && !db.columns.length) setDb({ columns: names });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [namesKey]);
    const toggle = (name: string) => setDb({ columns: names.filter((c) => (c === name ? !db.columns.includes(c) : db.columns.includes(c))) });
    if (columns.isError) return <p className={NOTE} role="alert">{refusalText(columns.error, t)}</p>;
    if (!all.length) return null;
    return (
        <fieldset className="flex max-h-56 flex-col gap-1 overflow-y-auto">
            <legend className="mb-1 text-xs font-medium text-[var(--text-primary)]">{t('studio_warehouse.db.columns', 'Columns to read')}</legend>
            {all.map((c) => (
                <label key={c.name} className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <Checkbox checked={db.columns.includes(c.name)} onChange={() => toggle(c.name)} />
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    <span className={MUTED}>{c.type}</span>
                </label>
            ))}
        </fieldset>
    );
}

const EMPTY: NewDatabaseConnection = { label: '', host: '', port: 5432, database: '', user: '', password: '', sslmode: 'require' };

/** "Connect a database": the form that saves a PostgreSQL connection; the password is sealed on the server and not shown again. */
function ConnectDatabase({ api, appId, t, onSaved }: { api: WarehouseApi; appId: string; t: T; onSaved: (c: { id: string; server: string | null }) => void }) {
    const [open, setOpen] = useState(false);
    const [form, setForm] = useState<NewDatabaseConnection>(EMPTY);
    const [error, setError] = useState<string | null>(null);
    const save = useWarehouseChange(appId, (c: NewDatabaseConnection) => api.saveDatabaseConnection(appId, c));
    const patch = (p: Partial<NewDatabaseConnection>) => setForm((f) => ({ ...f, ...p }));
    const complete = !!(form.host.trim() && form.database.trim() && form.user.trim() && form.password);
    const onSave = () => {
        setError(null);
        save.mutate({ ...form, label: form.label?.trim() || undefined, host: form.host.trim(), database: form.database.trim(), user: form.user.trim() }, {
            onSuccess: (c) => { setOpen(false); setForm(EMPTY); onSaved(c); toast.success(t('studio_warehouse.db.conn.saved', 'The connection is saved. Its password is stored sealed and is never shown again.')); },
            onError: (e) => setError(refusalText(e, t)),
        });
    };
    if (!open) return <span><Button size="sm" variant="ghost" onClick={() => setOpen(true)}>{t('studio_warehouse.db.connect', 'Connect a database')}</Button></span>;
    return (
        <section className="flex flex-col gap-2 rounded-lg border border-[var(--border-default)] p-3" aria-label={t('studio_warehouse.db.connect', 'Connect a database')}>
            <Labeled label={t('studio_warehouse.db.conn.label', 'Name')}>{(id) => <TextField id={id} value={form.label ?? ''} onChange={(e) => patch({ label: e.target.value })} />}</Labeled>
            <Labeled label={t('studio_warehouse.db.conn.host', 'Server')}>{(id) => <TextField id={id} value={form.host} placeholder="db.example.com" autoComplete="off" onChange={(e) => patch({ host: e.target.value })} />}</Labeled>
            <Labeled label={t('studio_warehouse.db.conn.port', 'Port')}>{(id) => <TextField id={id} value={String(form.port ?? '')} inputMode="numeric" onChange={(e) => patch({ port: Number(e.target.value) || undefined })} />}</Labeled>
            <Labeled label={t('studio_warehouse.db.conn.database', 'Database')}>{(id) => <TextField id={id} value={form.database} autoComplete="off" onChange={(e) => patch({ database: e.target.value })} />}</Labeled>
            <Labeled label={t('studio_warehouse.db.conn.user', 'User name')}>{(id) => <TextField id={id} value={form.user} autoComplete="off" onChange={(e) => patch({ user: e.target.value })} />}</Labeled>
            <Labeled label={t('studio_warehouse.db.conn.password', 'Password')}>{(id) => <TextField id={id} type="password" value={form.password} autoComplete="new-password" onChange={(e) => patch({ password: e.target.value })} />}</Labeled>
            <Labeled label={t('studio_warehouse.db.conn.sslmode', 'Connection security')}>{(id) => (
                <Select id={id} value={form.sslmode} onChange={(e) => patch({ sslmode: e.target.value as NewDatabaseConnection['sslmode'] })}>
                    <option value="require">{t('studio_warehouse.db.conn.ssl.require', 'Encrypted')}</option>
                    <option value="verify-full">{t('studio_warehouse.db.conn.ssl.verify', 'Encrypted, certificate checked')}</option>
                    <option value="disable">{t('studio_warehouse.db.conn.ssl.disable', 'Not encrypted')}</option>
                </Select>
            )}</Labeled>
            <p className={MUTED}>{t('studio_warehouse.db.conn.note', 'Use an account that may only read. The password is stored sealed with your other connections and is never shown again.')}</p>
            {error ? <p className={NOTE} role="alert">{error}</p> : null}
            <span className="flex gap-2">
                <Button size="sm" variant="primary" disabled={!complete} busy={save.isPending} onClick={onSave}>{t('studio_warehouse.db.conn.save', 'Save connection')}</Button>
                <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => { setOpen(false); setError(null); }}>{t('studio_warehouse.panel.cancel', 'Cancel')}</Button>
            </span>
        </section>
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
