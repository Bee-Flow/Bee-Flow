/**
 * Who reads a model table besides the owner: a role per checkbox and an optional row rule per role,
 * saved through the one save path of model table access (POST …/warehouse/models/:tableId/access,
 * after a confirmation, written to the audit log; a published app asks its go-live acknowledgements
 * first). The access grid of the Roles area opens it in its right panel for a model table's cell;
 * the model table's own screen shows it where that grid cannot be opened.
 */
import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Checkbox, TextField } from '@/ui/fields';
import { goLiveAskOf } from '@/api/studioWarehouseModels';
import type { GoLiveAsk, ModelTablesApi, ModelTablesView, ModelTableView } from '@/api/studioWarehouseModels';
import { refusalText } from '../sourcesModel';
import { useModelChange } from './modelTableQueries';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';

export interface ModelAccessFormProps {
    api: ModelTablesApi;
    appId: string;
    view: ModelTablesView;
    table: ModelTableView;
    disabled?: boolean;
    /** After a save went through. */
    onSaved?: () => void;
}

export default function ModelAccessForm({ api, appId, view, table, disabled = false, onSaved }: ModelAccessFormProps) {
    const { t } = useTranslation();
    const [roles, setRoles] = useState<string[]>(table.access.roles);
    const [rules, setRules] = useState<Record<string, string>>(table.access.rowFilters ?? {});
    const [asking, setAsking] = useState(false);
    // A published app: the check of the live app asks its own acknowledgement first (the panel asks it again).
    const [live, setLive] = useState<GoLiveAsk | null>(null);
    const save = useModelChange(appId, (goLiveAcks: string[]) => api.setAccess(appId, table.id, {
        roles, rowFilters: Object.fromEntries(Object.entries(rules).filter(([r, f]) => roles.includes(r) && f.trim())), ...(goLiveAcks.length ? { goLiveAcks } : {}),
    }));
    const names = roles.map((k) => view.roles.find((r) => r.key === k)?.name || k).join(', ');
    if (!view.roles.length) return <p className={MUTED}>{t('studio_warehouse.access.no_roles', 'This app has no roles yet. Add them under Roles first.')}</p>;
    const toggle = (key: string, on: boolean) => setRoles(on ? [...roles, key] : roles.filter((r) => r !== key));
    const send = (acks: string[]) => save.mutate(acks, {
        onSuccess: () => { toast.success(t('studio_warehouse.access.saved', 'Saved who reads this table.')); onSaved?.(); },
        onError: (e) => { const ask = goLiveAskOf(e); if (ask && !acks.length) setLive(ask); else toast.error(refusalText(e, t)); },
    });
    const onConfirm = () => { setAsking(false); send([]); };
    return (
        <>
            <p className={MUTED}>{t('studio_table.words.access_intro', 'Who reads this table besides you. A role reads every row, unless you give it a row rule. The rows come from loaded data and can hold personal data.')}</p>
            <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-xs font-medium text-[var(--text-primary)]">{t('studio_warehouse.access.roles', 'Roles that read it')}</legend>
                {view.roles.map((r) => (
                    <div key={r.key} className="flex flex-col gap-1">
                        <label className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                            <Checkbox checked={roles.includes(r.key)} disabled={disabled} onChange={(e) => toggle(r.key, e.target.checked)} />
                            {r.name}
                        </label>
                        {roles.includes(r.key) ? (
                            <label className="ml-6 flex flex-col gap-1">
                                <span className={MUTED}>{t('studio_warehouse.access.rule', 'Row rule for {role} (optional)', { role: r.name })}</span>
                                <TextField value={rules[r.key] ?? ''} disabled={disabled} onChange={(e) => setRules({ ...rules, [r.key]: e.target.value })} />
                            </label>
                        ) : null}
                    </div>
                ))}
            </fieldset>
            <p className={MUTED}>{t('studio_warehouse.access.rule_hint', 'For example record.email == viewer.email: the role then reads only those rows.')}</p>
            <div><Button size="sm" variant="primary" disabled={disabled} busy={save.isPending} onClick={() => setAsking(true)}>{t('studio_warehouse.access.save', 'Save who reads it')}</Button></div>
            <ConfirmDialog open={asking} onCancel={() => setAsking(false)} onConfirm={onConfirm}
                title={roles.length ? t('studio_warehouse.access.confirm_title', 'Give {roles} access to "{name}"?', { roles: names, name: table.name }) : t('studio_warehouse.access.confirm_none', 'Make "{name}" readable by you alone?', { name: table.name })}
                description={roles.length ? t('studio_table.words.access_confirm_body', 'They then read the rows of this table on every screen of the app. The rows come from loaded data and can hold personal data. This is recorded in the audit log.') : t('studio_warehouse.access.confirm_none_body', 'No role reads its rows any more. This is recorded in the audit log.')}
                confirmLabel={t('studio_warehouse.access.confirm', 'Confirm')} cancelLabel={t('studio_warehouse.create.cancel', 'Cancel')} />
            <ConfirmDialog open={!!live} onCancel={() => setLive(null)} onConfirm={() => { const acks = live?.missingAcks ?? []; setLive(null); send(acks); }}
                title={t('studio_warehouse.access.live_title', 'This app is published')}
                description={live ? <LiveAsk ask={live} t={t} /> : ''}
                confirmLabel={t('studio_warehouse.access.confirm', 'Confirm')} cancelLabel={t('studio_warehouse.create.cancel', 'Cancel')} />
        </>
    );
}

type Said = { key: string; values?: Record<string, unknown> };
const isSaid = (v: unknown): v is Said => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Said).key === 'string';

/** One value of a sentence: a text or number as it is, a sentence of its own in the reader's language, a list joined. */
function valueText(v: unknown, t: T): string {
    if (typeof v === 'string' || typeof v === 'number') return String(v);
    if (Array.isArray(v)) return v.map((x) => valueText(x, t)).filter(Boolean).join(', ');
    return isSaid(v) ? saidText(v, '', t) : '';
}

/** A sentence of the server by its key, in the reader's language (its values too); its English without a key. */
function saidText(said: Said | undefined, english: string, t: T): string {
    if (!said) return english;
    const values = Object.fromEntries(Object.entries(said.values ?? {}).map(([k, v]) => [k, valueText(v, t)]));
    return t(said.key, english, values);
}

/** What the check of the live app asks to acknowledge: its sentence and a line per change to acknowledge. */
function LiveAsk({ ask, t }: { ask: GoLiveAsk; t: T }) {
    return (
        <span className="flex flex-col gap-1">
            <span>{saidText(ask.sentenceMsg, ask.sentence, t)}</span>
            {ask.lines.filter((l) => l.need === 'ack').map((l) => <span key={l.key}>· {saidText(l.msg, l.text, t)}</span>)}
        </span>
    );
}
