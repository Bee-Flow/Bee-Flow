import { useState } from 'react';
import { CircleCheck, Plug, RadioTower } from 'lucide-react';
import type { DatabaseCheck, NewDatabaseConnection, WarehouseApi } from '@/api/studioWarehouse';
import Modal from '@/components/shared/Modal';
import toast from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import Labeled from './Labeled';
import { refusalText } from './sourcesModel';
import { useRefreshWarehouse } from './warehouseQueries';

interface Props {
    api: WarehouseApi;
    appId: string;
    engine: 'postgres' | 'firebird';
    t: TranslateFn;
    onSaved: (connection: { id: string; server: string | null }) => void;
}

const MUTED = 'text-xs leading-5 text-[var(--text-secondary)]';
function initial(engine: Props['engine']): NewDatabaseConnection {
    const common = { engine, label: '', host: '', database: '', user: '', password: '' };
    return engine === 'postgres' ? { ...common, port: 5432, sslmode: 'require' } : { ...common, port: 3050, charset: 'UTF8' };
}

export default function ConnectDatabase(props: Props) {
    const [open, setOpen] = useState(false);
    return (
        <div>
            <Button icon={Plug} size="sm" onClick={() => setOpen(true)}>{props.t('studio_warehouse.db.connect', 'Connect a database')}</Button>
            {open && <ConnectionForm key={props.engine} {...props} close={() => setOpen(false)} />}
        </div>
    );
}

type FormProps = Props & { close: () => void };
type Patch = (change: Partial<NewDatabaseConnection>) => void;

/** This attempt and its check live only inside the open dialog, outside the query cache. */
function useConnectionForm({ engine, api, appId, t, onSaved, close }: FormProps) {
    const [form, setForm] = useState(() => initial(engine));
    const [port, setPort] = useState(String(form.port));
    const [error, setError] = useState<string | null>(null);
    const [check, setCheck] = useState<DatabaseCheck | null>(null);
    const [busy, setBusy] = useState<'test' | 'save' | null>(null);
    const refresh = useRefreshWarehouse(appId);
    const patch: Patch = (change) => {
        setError(null);
        setCheck(null);
        setForm((f) => ({ ...f, ...change }));
    };
    const validPort = Number.isInteger(Number(port)) && Number(port) >= 1 && Number(port) <= 65535;
    const complete = !!(form.host.trim() && form.database.trim() && form.user.trim() && form.password);
    const submit = async (action: 'test' | 'save') => {
        if (busy || !complete || !validPort) return;
        setBusy(action);
        setError(null);
        const input = {
            ...form, port: Number(port), label: form.label?.trim() || undefined,
            host: form.host.trim(), database: form.database.trim(), user: form.user.trim(),
        };
        try {
            if (action === 'test' || !check) {
                const result = await api.testDatabaseConnection(appId, input);
                setCheck(result);
                if (action === 'test' || result.relations === 0) return;
            }
            const saved = await api.saveDatabaseConnection(appId, input);
            setForm(initial(engine));
            await refresh();
            onSaved(saved);
            close();
            toast.success(t('studio_warehouse.db.conn.saved', 'The connection is saved. Its password is stored sealed and is never shown again.'));
        } catch (e) {
            setCheck(null);
            setError(refusalText(e, t));
        } finally {
            setBusy(null);
        }
    };
    return { form, port, setPort, error, busy, check, patch, submit, validPort, complete };
}

function ConnectionForm(props: FormProps) {
    const { engine, t, close } = props;
    const { form, port, setPort, error, busy, check, patch, submit, validPort, complete } = useConnectionForm(props);
    const title = engine === 'postgres' ? t('studio_workspace.connect_pg', 'Connect to PostgreSQL') : t('studio_workspace.connect_fb', 'Connect to Firebird');
    const disabled = !complete || !validPort || busy !== null;
    return (
        <Modal open onClose={() => { if (!busy) close(); }} size="md" title={title}
            footer={<div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" disabled={!!busy} onClick={close}>{t('studio_warehouse.panel.cancel', 'Cancel')}</Button>
                <Button icon={RadioTower} disabled={disabled} busy={busy === 'test'} onClick={() => { void submit('test'); }}>
                    {t('studio_workspace.test_connection', 'Test connection')}
                </Button>
                <Button variant="primary" icon={Plug} disabled={disabled} busy={busy === 'save'} onClick={() => { void submit('save'); }}>
                    {t('studio_warehouse.db.conn.save', 'Save connection')}
                </Button>
            </div>}>
            <fieldset disabled={!!busy} aria-busy={!!busy} className="studio-pg-form">
                <Labeled label={t('studio_warehouse.db.conn.label', 'Name')}>{(id) => <TextField id={id} value={form.label ?? ''} onChange={(e) => patch({ label: e.target.value })} />}</Labeled>
                <Labeled label={t('studio_warehouse.db.conn.host', 'Server')}>{(id) => <TextField id={id} value={form.host} placeholder="db.example.com" autoComplete="off" onChange={(e) => patch({ host: e.target.value })} />}</Labeled>
                <Labeled label={t('studio_warehouse.db.conn.port', 'Port')}>{(id) => <TextField id={id} type="number" min={1} max={65535} value={port} inputMode="numeric" onChange={(e) => { setPort(e.target.value); patch({}); }} />}</Labeled>
                <Labeled label={t('studio_warehouse.db.conn.database', 'Database')}>{(id) => <TextField id={id} value={form.database} autoComplete="off" onChange={(e) => patch({ database: e.target.value })} />}</Labeled>
                <Labeled label={t('studio_warehouse.db.conn.user', 'User name')}>{(id) => <TextField id={id} value={form.user} autoComplete="off" onChange={(e) => patch({ user: e.target.value })} />}</Labeled>
                <Labeled label={t('studio_warehouse.db.conn.password', 'Password')}>{(id) => <TextField id={id} type="password" value={form.password} autoComplete="new-password" onChange={(e) => patch({ password: e.target.value })} />}</Labeled>
                <ConnectionOptions engine={engine} t={t} form={form} patch={patch} />
            </fieldset>
            {!validPort && <p className={MUTED} role="alert">{t('studio_workspace.connection_port', 'Enter a port between 1 and 65535.')}</p>}
            <p className={MUTED}>{t('studio_warehouse.db.conn.note', 'Use an account that may only read. The password is stored sealed with your other connections and is never shown again.')}</p>
            {check && <CheckResult check={check} t={t} />}
            {error && <p className="mt-2 text-sm text-[var(--ui-danger)]" role="alert">{error}</p>}
        </Modal>
    );
}

function ConnectionOptions({ engine, t, form, patch }: Pick<Props, 'engine' | 't'> & { form: NewDatabaseConnection; patch: Patch }) {
    if (engine === 'firebird') return (
        <Labeled label={t('studio_workspace.charset', 'Character set')}>{(id) => (
            <TextField id={id} value={form.charset} placeholder="UTF8" onChange={(e) => patch({ charset: e.target.value })} />
        )}</Labeled>
    );
    return (
        <Labeled label={t('studio_warehouse.db.conn.sslmode', 'Connection security')}>{(id) => (
            <Select id={id} value={form.sslmode} onChange={(e) => patch({ sslmode: e.target.value as NewDatabaseConnection['sslmode'] })}>
                <option value="require">{t('studio_warehouse.db.conn.ssl.require', 'Encrypted')}</option>
                <option value="verify-full">{t('studio_warehouse.db.conn.ssl.verify', 'Encrypted, certificate checked')}</option>
                <option value="disable">{t('studio_warehouse.db.conn.ssl.disable', 'Not encrypted')}</option>
            </Select>
        )}</Labeled>
    );
}

function CheckResult({ check, t }: { check: DatabaseCheck; t: TranslateFn }) {
    const accessible = check.relations > 0;
    const message = accessible
        ? t('studio_workspace.test_success', 'Connected. Tables and views found · {n}', { n: check.limited ? `${check.relations}+` : check.relations })
        : t('studio_workspace.test_no_tables', 'Connected, but no tables or views are visible. Check read permissions or save this empty connection.');
    return <p className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--bg-tertiary)] p-3 text-sm" role="status">
        <CircleCheck size={16} aria-hidden="true" className="shrink-0 text-[var(--accent-primary)]" />{message}
    </p>;
}
