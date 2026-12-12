import { useState } from 'react';
import { Plug } from 'lucide-react';
import type { NewDatabaseConnection, WarehouseApi } from '@/api/studioWarehouse';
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
    t: TranslateFn;
    onSaved: (connection: { id: string; server: string | null }) => void;
}

const MUTED = 'text-xs leading-5 text-[var(--text-secondary)]';
const EMPTY: NewDatabaseConnection = { label: '', host: '', port: 5432, database: '', user: '', password: '', sslmode: 'require' };

export default function ConnectDatabase(props: Props) {
    const [open, setOpen] = useState(false);
    return (
        <div>
            <Button icon={Plug} size="sm" onClick={() => setOpen(true)}>{props.t('studio_warehouse.db.connect', 'Connect a database')}</Button>
            {open && <ConnectionForm {...props} close={() => setOpen(false)} />}
        </div>
    );
}

/** The form lives for one attempt. Only the saved id and server go back to the source draft. */
function ConnectionForm({ api, appId, t, onSaved, close }: Props & { close: () => void }) {
    const [form, setForm] = useState<NewDatabaseConnection>(EMPTY);
    const [port, setPort] = useState(String(EMPTY.port));
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const refresh = useRefreshWarehouse(appId);
    const patch = (change: Partial<NewDatabaseConnection>) => setForm((f) => ({ ...f, ...change }));
    const validPort = Number.isInteger(Number(port)) && Number(port) >= 1 && Number(port) <= 65535;
    const complete = !!(form.host.trim() && form.database.trim() && form.user.trim() && form.password);
    const save = async () => {
        if (busy || !complete || !validPort) return;
        setBusy(true);
        setError(null);
        try {
            // Call the typed adapter directly. Never retain the sign-in form as mutation cache variables.
            const saved = await api.saveDatabaseConnection(appId, {
                ...form, port: Number(port), label: form.label?.trim() || undefined,
                host: form.host.trim(), database: form.database.trim(), user: form.user.trim(),
            });
            setForm(EMPTY);
            await refresh();
            onSaved(saved);
            close();
            toast.success(t('studio_warehouse.db.conn.saved', 'The connection is saved. Its password is stored sealed and is never shown again.'));
        } catch (e) {
            setError(refusalText(e, t));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Modal open onClose={() => { if (!busy) close(); }} size="md" title={t('studio_workspace.connect_pg', 'Connect to PostgreSQL')}
            footer={<div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" disabled={busy} onClick={close}>{t('studio_warehouse.panel.cancel', 'Cancel')}</Button>
                <Button variant="primary" icon={Plug} disabled={!complete || !validPort} busy={busy} onClick={() => { void save(); }}>
                    {t('studio_warehouse.db.conn.save', 'Save connection')}
                </Button>
            </div>}>
            <fieldset disabled={busy} aria-busy={busy} className="studio-pg-form">
                <Labeled label={t('studio_warehouse.db.conn.label', 'Name')}>{(id) => <TextField id={id} value={form.label ?? ''} onChange={(e) => patch({ label: e.target.value })} />}</Labeled>
                <Labeled label={t('studio_warehouse.db.conn.host', 'Server')}>{(id) => <TextField id={id} value={form.host} placeholder="db.example.com" autoComplete="off" onChange={(e) => patch({ host: e.target.value })} />}</Labeled>
                <Labeled label={t('studio_warehouse.db.conn.port', 'Port')}>{(id) => <TextField id={id} type="number" min={1} max={65535} value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value)} />}</Labeled>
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
            </fieldset>
            {!validPort && <p className={MUTED} role="alert">{t('studio_workspace.connection_port', 'Enter a port between 1 and 65535.')}</p>}
            <p className={MUTED}>{t('studio_warehouse.db.conn.note', 'Use an account that may only read. The password is stored sealed with your other connections and is never shown again.')}</p>
            {error && <p className="mt-2 text-sm text-[var(--ui-danger)]" role="alert">{error}</p>}
        </Modal>
    );
}
