/**
 * An erasure request for one person: the owner types the value that identifies them (an e-mail
 * address, a customer number), sees per table how many rows hold it and which model tables made from
 * those rows lose them (a grouped or joined one is emptied and filled again; an emptied picture in
 * time loses its past periods for good), and what stays outside
 * the app's reach. After a confirmation the person is erased through the erase register of loaded
 * data, and a receipt the owner can keep is shown and downloaded. The value is typed here and sent
 * to the server; it is in no receipt, audit line or toast.
 */
import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import type { ErasureOutside, ErasurePreview, ErasureReceipt, ModelErasePreview, PrivacyApi } from '@/api/studioWarehousePrivacy';
import { refusalText } from '../../warehouse/sourcesModel';
import { receiptText, searchedText } from './privacyWords';
import type { T } from './privacyWords';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

export interface ErasureRequestProps {
    appId: string;
    appName: string;
    api: PrivacyApi;
    t: T;
    disabled?: boolean;
    /** After an erase, so the register and the grid are read again. */
    onErased?: () => void;
}

function Outside({ outside, t }: { outside: ErasureOutside; t: T }) {
    const lines = [
        ...outside.appTables.map((x) => t('studio_privacy.erasure.outside_app', '{name}: a table of the app itself. Remove the person\'s rows there.', { name: x.name })),
        ...outside.sources.map((x) => t('studio_privacy.erasure.outside_source', '{name}: the system the data comes from is not changed from here.', { name: x.name })),
        ...outside.unsearchable.map((x) => t('studio_privacy.erasure.outside_unsearchable', '{name}: no column is marked personal, so it is not searched. Mark the column that identifies a person first.', { name: x.name })),
    ];
    if (!lines.length) return null;
    return (
        <div className="flex flex-col gap-1" data-testid="erasure-outside">
            <h4 className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_privacy.erasure.outside', 'Not changed from here')}</h4>
            <ul className={`flex list-disc flex-col gap-0.5 pl-5 ${MUTED}`}>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
        </div>
    );
}

function modelText(m: ModelErasePreview, t: T): string {
    if (m.lost) return t('studio_privacy.erasure.model_lost', '{name}: its {rows} rows are emptied; a refresh takes only the picture of this period again, so the past periods are lost', { name: m.name, rows: m.rows });
    if (m.emptied) return t('studio_privacy.erasure.model_emptied', '{name}: its {rows} rows are emptied, then filled again without the person', { name: m.name, rows: m.rows });
    return t('studio_privacy.erasure.model_rows', '{name}: {rows} rows removed', { name: m.name, rows: m.rows });
}

function Searched({ preview, t }: { preview: ErasurePreview; t: T }) {
    const lines = preview.tables.map((x) => ({ id: x.tableId, text: `${x.name}: ${searchedText(x.columns, t)}`, any: x.columns?.length })).filter((l) => l.any);
    if (!lines.length) return null;
    return <ul className={`flex flex-col gap-0.5 ${MUTED}`} data-testid="erasure-searched">{lines.map((l) => <li key={l.id}>{l.text}</li>)}</ul>;
}

function Found({ preview, t }: { preview: ErasurePreview; t: T }) {
    if (!preview.rows) {
        return (
            <div className="flex flex-col gap-1" data-testid="erasure-none">
                <p className="text-sm text-[var(--text-primary)]">{t('studio_privacy.erasure.none', 'No row of the loaded data holds this value.')}</p>
                <Searched preview={preview} t={t} />
            </div>
        );
    }
    return (
        <ul className="flex flex-col gap-1 text-sm text-[var(--text-primary)]" data-testid="erasure-found">
            {preview.tables.filter((x) => x.rows).map((x) => (
                <li key={x.tableId} data-found={x.tableId}>
                    {t('studio_privacy.erasure.table_rows', '{name}: {rows} rows removed', { name: x.name, rows: x.rows })}
                    {searchedText(x.columns, t) && <div className={`ml-4 ${MUTED}`} data-searched={x.tableId}>{searchedText(x.columns, t)}</div>}
                    {x.models.map((m) => (
                        <div key={m.tableId} className={`ml-4 ${MUTED}`} data-found-model={m.tableId}>
                            {modelText(m, t)}
                        </div>
                    ))}
                </li>
            ))}
        </ul>
    );
}

function download(text: string, receiptId: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `erasure-receipt-${receiptId}.txt`;
    a.click();
    URL.revokeObjectURL(url);
}

function Receipt({ receipt, appName, t }: { receipt: ErasureReceipt; appName: string; t: T }) {
    const text = receiptText(receipt, appName, t);
    return (
        <div className="flex flex-col gap-2 rounded-lg border p-3 border-[var(--border-default)]" data-testid="erasure-receipt">
            <p className="text-sm text-[var(--text-primary)]">{t('studio_privacy.erasure.done', 'Erased: {rows} rows. Keep the receipt with the request.', { rows: receipt.rows })}</p>
            <pre className="whitespace-pre-wrap text-xs text-[var(--text-secondary)]">{text}</pre>
            <div><Button size="sm" onClick={() => download(text, receipt.receiptId)}>{t('studio_privacy.erasure.download', 'Download the receipt')}</Button></div>
        </div>
    );
}

export default function ErasureRequest({ appId, appName, api, t, disabled = false, onErased }: ErasureRequestProps) {
    const [value, setValue] = useState('');
    const [preview, setPreview] = useState<ErasurePreview | null>(null);
    const [receipt, setReceipt] = useState<ErasureReceipt | null>(null);
    const [busy, setBusy] = useState<'find' | 'erase' | null>(null);
    const [asking, setAsking] = useState(false);
    const find = async () => {
        setBusy('find'); setReceipt(null);
        try { setPreview(await api.previewErasure(appId, value.trim())); } catch (e) { toast.error(refusalText(e, t)); } finally { setBusy(null); }
    };
    const erase = async () => {
        setAsking(false); setBusy('erase');
        try {
            setReceipt(await api.erase(appId, value.trim()));
            setPreview(null); setValue('');
            onErased?.();
        } catch (e) { toast.error(refusalText(e, t)); } finally { setBusy(null); }
    };
    return (
        <div className="flex flex-col gap-3" data-testid="erasure-request">
            <p className={MUTED}>{t('studio_privacy.erasure.intro', 'Someone asked to be erased. Type the value that identifies them in a column marked personal, such as an e-mail address or a customer number.')}</p>
            <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (value.trim()) void find(); }}>
                <TextField aria-label={t('studio_privacy.erasure.value', 'Value that identifies the person')} value={value} autoComplete="off" disabled={disabled}
                    onChange={(e) => { setValue(e.target.value); setPreview(null); }} className="w-72" />
                <Button size="sm" type="submit" disabled={disabled || !value.trim()} busy={busy === 'find'}>{t('studio_privacy.erasure.find', 'Find')}</Button>
            </form>
            {preview ? (
                <>
                    <Found preview={preview} t={t} />
                    <Outside outside={preview.outside} t={t} />
                    {preview.rows ? <div><Button size="sm" variant="danger" disabled={disabled} busy={busy === 'erase'} onClick={() => setAsking(true)}>{t('studio_privacy.erasure.erase', 'Erase and write the receipt')}</Button></div> : null}
                </>
            ) : null}
            {receipt ? <Receipt receipt={receipt} appName={appName} t={t} /> : null}
            <ConfirmDialog open={asking} destructive onCancel={() => setAsking(false)} onConfirm={() => { void erase(); }}
                title={t('studio_privacy.erasure.confirm_title', 'Erase this person from the loaded data?')}
                description={t('studio_privacy.erasure.confirm_body', '{rows} rows are removed for good, and the person is kept out of later loads. This is recorded in the audit log without the value.', { rows: preview?.rows ?? 0 })}
                confirmLabel={t('studio_privacy.erasure.confirm', 'Erase')} cancelLabel={t('studio_privacy.erasure.cancel', 'Cancel')} />
        </div>
    );
}
