import { useRef, useState } from 'react';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import { SearchField } from '@/ui/fields';
import { FIELD, PRIMARY_BTN, SECONDARY_BTN } from '../Builder/settings/settingsUi';
import { buildBlock, httpsBase, MAX_SELECTED, MAX_SPEC_BYTES, readSpec, type ApiPreview, type Operation } from './openApi';

interface Props {
    initial?: ApiPreview | null;
    onClose: () => void;
    create: (block: ReturnType<typeof buildBlock>) => Promise<unknown>;
    onSaved: () => void;
    openDraft: (id: string) => void;
}
interface RowProps {
    operation: Operation;
    selected: boolean;
    disabled: boolean;
    toggle: () => void;
}
interface Result { label: string; id: string | null }

const labelOf = (op: Operation) => op.method + ' ' + op.path;

function OperationRow({ operation, selected, disabled, toggle }: RowProps) {
    const { t } = useTranslation();
    const write = !['GET', 'HEAD'].includes(operation.method);
    return (
        <li className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)]">
            <label className="flex items-start gap-2 p-3">
                <input type="checkbox" className="mt-1" checked={selected} disabled={disabled} onChange={toggle} aria-label={labelOf(operation)} />
                <span className="min-w-0 space-y-1">
                    <span className="block break-all font-mono text-[var(--text-primary)]">{labelOf(operation)}</span>
                    {!!operation.inputs.length && (
                        <span className="block break-words text-[var(--text-secondary)]">
                            {t('automation_actions.openapi.inputs', 'Inputs')} · {operation.inputs.map(i => [i.name, i.type, i.required && t('automation_actions.openapi.required', 'required')].filter(Boolean).join(' ')).join(', ')}
                        </span>
                    )}
                    {write && <span className="block text-[var(--warning-ink)]">{t('automation_actions.openapi.write', 'Can change data')}</span>}
                    {operation.needsAuth && <span className="block text-[var(--text-secondary)]">{t('automation_actions.openapi.auth', 'Connect a credential')}</span>}
                    {operation.overridesServer && <span className="block text-[var(--warning-ink)]">{t('automation_actions.openapi.override', 'This operation specifies its own server. The base URL above replaces it.')}</span>}
                </span>
            </label>
        </li>
    );
}

interface Selection {
    data: ApiPreview;
    address: string;
    setAddress: (value: string) => void;
    selected: Set<Operation>;
    toggle: (op: Operation) => void;
}

function OperationPicker({ data, address, setAddress, selected, toggle }: Selection) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState('');
    const visible = data.operations.filter(op => labelOf(op).toLowerCase().includes(filter.trim().toLowerCase()));
    return <>
        {data.skipped > 0 && <p className="text-[var(--warning-ink)]">{t('automation_actions.openapi.skipped', 'Skipped {count} unsupported operations. Check paths, headers, cookies, external references, parameter types and request formats in the file.', { count: data.skipped })}</p>}
        {data.operations.length > 0 && <>
            <label className="block space-y-1">
                <span>{t('automation_actions.openapi.base', 'HTTPS base URL for all selected operations')}</span>
                <input type="url" required autoComplete="off" spellCheck={false} value={address} className={FIELD} onChange={e => setAddress(e.target.value)} />
            </label>
            {!httpsBase(address) && <p className="text-[var(--error-ink)]">{t('automation_actions.openapi.bad_base', 'Enter a public HTTPS address without credentials, placeholders, a query or a fragment.')}</p>}
            <SearchField value={filter} onChange={setFilter}
                placeholder={t('automation_actions.openapi.find', 'Filter by method or path')} label={t('automation_actions.openapi.find', 'Filter by method or path')} />
            <p aria-live="polite">{t('automation_actions.openapi.selection', '{selected} of {total} operations selected. Select up to 20.', { selected: selected.size, total: data.operations.length })}</p>
            <ul className="max-h-[34vh] space-y-1.5 overflow-y-auto">
                {visible.map(op => <OperationRow key={labelOf(op)} operation={op} selected={selected.has(op)}
                    disabled={selected.size >= MAX_SELECTED && !selected.has(op)} toggle={() => toggle(op)} />)}
            </ul>
        </>}
    </>;
}

async function saveBlock(op: Operation, address: string, create: Props['create']): Promise<Result> {
    const label = labelOf(op);
    try {
        const reply = await create(buildBlock(op, address)) as { step?: { id?: string } };
        const id = reply?.step?.id;
        return { label, id: typeof id === 'string' && id.trim() ? id : null };
    } catch {
        // A lost response can mean a saved draft. Never replay it automatically.
        return { label, id: null };
    }
}

function Saved({ rows, openDraft }: { rows: Result[]; openDraft: Props['openDraft'] }) {
    const { t } = useTranslation();
    return (
        <div className="space-y-3 text-[13px]">
            <p>{t('automation_actions.openapi.done', 'Drafts stay private until you publish and share them. No requests were made to the API.')}</p>
            {rows.map(({ label, id }) => (
                <div key={label} className="flex items-center justify-between gap-2">
                    <code className="break-all">{label}</code>
                    {id ? <button className={SECONDARY_BTN} type="button" onClick={() => openDraft(id)}>{t('automation_actions.openapi.open', 'Open draft')}</button>
                        : <span role="alert" className="text-[var(--error-ink)]">{t('automation_actions.openapi.missing', 'Could not confirm this draft. Check your library before trying again.')}</span>}
                </div>
            ))}
        </div>
    );
}

function useSelection(initial?: ApiPreview | null) {
    const [data, setData] = useState<ApiPreview | null>(initial ?? null);
    const [address, setAddress] = useState(initial?.base ?? '');
    const [approved, approve] = useState(false);
    const [selected, change] = useState(new Set<Operation>());
    const [invalid, setInvalid] = useState(initial === null);
    const [reading, setReading] = useState(false);
    const load = async (file: File) => {
        change(new Set());
        approve(false);
        setData(null);
        setReading(true);
        const preview = file.size <= MAX_SPEC_BYTES ? await file.text().then(readSpec).catch(() => null) : null;
        setInvalid(!preview);
        setAddress(preview?.base ?? '');
        setData(preview);
        setReading(false);
    };
    const toggle = (operation: Operation) => {
        approve(false);
        change(current => {
            const next = new Set(current);
            if (next.has(operation)) next.delete(operation);
            else if (next.size < MAX_SELECTED) next.add(operation);
            return next;
        });
    };
    return { data, address, setAddress: (url: string) => { setAddress(url); approve(false); },
        selected, toggle, approved, approve, load, invalid, reading };
}

export default function OpenApiImportDialog({ onClose, create, onSaved, openDraft, initial }: Props) {
    const { t } = useTranslation();
    const s = useSelection(initial);
    const busy = useRef(false);
    const [saving, setSaving] = useState(false);
    const [rows, setRows] = useState<Result[] | null>(null);
    const enabled = !!httpsBase(s.address) && s.selected.size > 0 && s.approved && !s.reading && !saving;
    const save = async () => {
        if (busy.current || !enabled) return;
        busy.current = true;
        setSaving(true);
        const results: Result[] = [];
        for (const op of s.selected) results.push(await saveBlock(op, s.address, create));
        setRows(results);
        setSaving(false);
        busy.current = false;
        onSaved();
    };
    const close = () => { if (!busy.current) onClose(); };
    const footer = (
        <div className="flex justify-end gap-2">
            <button type="button" className={SECONDARY_BTN} onClick={close} disabled={saving}>{t('automation_actions.openapi.close', 'Close')}</button>
            {!rows && <button type="button" className={PRIMARY_BTN} disabled={!enabled} onClick={save}>
                {saving ? t('automation_actions.openapi.saving', 'Saving drafts…') : t('automation_actions.openapi.save', 'Save private drafts')}
            </button>}
        </div>
    );
    return (
        <Modal open onClose={close} title={t('automation_actions.openapi.menu', 'Import OpenAPI operations')} footer={footer} size="lg">
            {rows ? <Saved rows={rows} openDraft={openDraft} /> : (
                <fieldset disabled={saving || s.reading} className="min-w-0 space-y-3 text-[13px]">
                    <p>{t('automation_actions.openapi.help', 'Choose a local Swagger 2.0 or OpenAPI 3 JSON file up to 1 MiB. Each selected operation becomes a private draft building block.')}</p>
                    <input type="file" accept=".json,application/json" aria-label={t('automation_actions.openapi.file', 'OpenAPI file')} className={FIELD}
                        onChange={e => { const file = e.target.files?.[0]; if (file) void s.load(file); }} />
                    {s.invalid && <p role="alert" className="text-[var(--error-ink)]">{t('automation_actions.openapi.invalid', 'Choose a valid OpenAPI JSON file with up to 1,000 operations and a size of at most 1 MiB.')}</p>}
                    {s.data && <OperationPicker {...s} data={s.data} />}
                    {!!s.selected.size && <>
                        <p>{t('automation_actions.openapi.review', 'Review each destination and path for sensitive data. Your browser sends only the selected block definitions to Bee Flow. Connect credentials separately and test each block before publishing.')}</p>
                        <label className="flex items-center gap-2">
                            <input type="checkbox" checked={s.approved} onChange={e => s.approve(e.target.checked)} />
                            {t('automation_actions.openapi.approval', 'I checked the base URL and the selected paths.')}
                        </label>
                    </>}
                </fieldset>
            )}
        </Modal>
    );
}
