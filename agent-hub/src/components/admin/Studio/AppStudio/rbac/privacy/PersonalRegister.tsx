/**
 * The register of personal data: every column that is personal, why (a person marked it at its
 * source, its name says so, or it is made from one that is), which roles read it, where it travels and
 * how long it is kept. A table of loaded data can be scanned for columns nobody decided about; each
 * proposal is decided with one click, "Personal" or "Not personal", saved where the marks live (the
 * source's settings). A column marked by a person, or recognised by its name (a name can be wrong), can be
 * declared not personal the same way. What the product does not know is said plainly underneath.
 */
import { useState } from 'react';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import type { Decision, PrivacyApi, PrivacyOverview, RegisterTable, ScanAnswer } from '@/api/studioWarehousePrivacy';
import { refusalText } from '../../warehouse/sourcesModel';
import { kindText, originText, retentionText } from './privacyWords';
import type { T } from './privacyWords';

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const TH = 'border-b px-2 py-1.5 text-left text-xs font-medium text-[var(--text-secondary)] border-[var(--border-default)]';
const TD = 'border-b px-2 py-1.5 align-top text-sm text-[var(--text-primary)] border-[var(--border-default)]';

export interface PersonalRegisterProps {
    appId: string;
    api: PrivacyApi;
    overview: PrivacyOverview;
    t: T;
    disabled?: boolean;
    /** After a decision was saved, so the register is read again. */
    onChanged: () => void;
}

function useDecide(appId: string, api: PrivacyApi, t: T, onDone: () => void) {
    const [busy, setBusy] = useState<string | null>(null);
    const decide = async (tableId: string, column: string, decision: Decision) => {
        setBusy(`${tableId}:${column}`);
        try {
            await api.decide(appId, { tableId, column, decision });
            toast.success(decision === 'personal' ? t('studio_privacy.register.marked', 'Marked as personal.') : t('studio_privacy.register.unmarked', 'Saved as not personal.'));
            onDone();
        } catch (e) { toast.error(refusalText(e, t)); } finally { setBusy(null); }
    };
    return { busy, decide };
}

function ScanLine({ appId, api, table, t, disabled, decide, busy }: { appId: string; api: PrivacyApi; table: RegisterTable; t: T; disabled: boolean; decide: (tableId: string, column: string, d: Decision) => Promise<void>; busy: string | null }) {
    const [answer, setAnswer] = useState<ScanAnswer | null>(null);
    const [scanning, setScanning] = useState(false);
    const scan = async () => {
        setScanning(true);
        try { setAnswer(await api.scan(appId, table.tableId)); } catch (e) { toast.error(refusalText(e, t)); } finally { setScanning(false); }
    };
    const after = async (column: string, d: Decision) => {
        await decide(table.tableId, column, d);
        setAnswer((a) => (a ? { ...a, proposals: a.proposals.filter((p) => p.column !== column) } : a));
    };
    return (
        <li className="flex flex-col gap-1 border-t pt-2 border-[var(--border-default)]" data-scan-table={table.tableId}>
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-[var(--text-primary)]">{table.name}</span>
                <Button size="sm" variant="ghost" disabled={disabled} busy={scanning} onClick={scan}>{t('studio_privacy.register.scan', 'Look for personal data')}</Button>
                {answer ? <span className={MUTED}>{answer.sampled === 1 ? t('studio_privacy.register.sampled_one', '1 row looked at') : t('studio_privacy.register.sampled', '{rows} rows looked at', { rows: answer.sampled })}</span> : null}
            </div>
            {answer?.unchecked.length ? <p className={MUTED} data-testid="scan-unchecked">{t('studio_privacy.register.unchecked', 'The full scan for personal data could not run, so these columns were only checked for e-mail addresses, IBANs and phone numbers: {columns}.', { columns: (answer.uncheckedNames ?? answer.unchecked).join(', ') })}</p> : null}
            {answer && !answer.proposals.length && !answer.unchecked.length ? <p className={MUTED}>{t('studio_privacy.register.nothing_found', 'No other column looks personal in these rows.')}</p> : null}
            {answer?.proposals.map((p) => (
                <div key={p.column} className="flex flex-wrap items-center gap-2" data-proposal={p.column}>
                    <span className="text-sm text-[var(--text-primary)]">{t('studio_privacy.register.proposal', '{column} looks like {kind}', { column: p.name, kind: kindText(p.kind, t) })}</span>
                    <Button size="sm" disabled={disabled} busy={busy === `${table.tableId}:${p.column}`} onClick={() => after(p.column, 'personal')}>{t('studio_privacy.register.mark', 'Personal')}</Button>
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => after(p.column, 'not_personal')}>{t('studio_privacy.register.not_personal', 'Not personal')}</Button>
                </div>
            ))}
        </li>
    );
}

function NotKnown({ t }: { t: T }) {
    return (
        <div className="flex flex-col gap-1" data-testid="register-not-known">
            <h4 className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_privacy.register.not_known_title', 'What this register does not know')}</h4>
            <ul className={`flex list-disc flex-col gap-0.5 pl-5 ${MUTED}`}>
                <li>{t('studio_privacy.register.not_known_who', 'Who marked a column and when: the mark is kept, its author is not.')}</li>
                <li>{t('studio_privacy.register.not_known_values', 'Personal values in columns nobody marked: a scan looks at a sample of the loaded rows, and only when you ask.')}</li>
                <li>{t('studio_privacy.register.not_known_app', 'The tables of the app itself are not scanned, and nothing removes their rows after a time.')}</li>
                <li>{t('studio_privacy.register.not_known_outside', 'What the systems the data comes from keep: that is decided there.')}</li>
            </ul>
        </div>
    );
}

export default function PersonalRegister({ appId, api, overview, t, disabled = false, onChanged }: PersonalRegisterProps) {
    const { busy, decide } = useDecide(appId, api, t, onChanged);
    const roleName = (key: string) => overview.grid.roles.find((r) => r.key === key)?.name ?? key;
    const decidable = overview.tables.filter((x) => x.decidable);
    return (
        <div className="flex flex-col gap-3">
            {overview.columns.length ? (
                <div className="overflow-x-auto">
                    <table className="w-full border-collapse" data-testid="personal-register">
                        <thead><tr>
                            <th className={TH}>{t('studio_privacy.register.column', 'Column')}</th>
                            <th className={TH}>{t('studio_privacy.register.kind', 'Kind')}</th>
                            <th className={TH}>{t('studio_privacy.register.why', 'Why')}</th>
                            <th className={TH}>{t('studio_privacy.register.seen_by', 'Read by')}</th>
                            <th className={TH}>{t('studio_privacy.register.travels', 'Travels to')}</th>
                            <th className={TH}>{t('studio_privacy.register.kept', 'Kept')}</th>
                            <th className={TH}><span className="sr-only">{t('studio_privacy.register.decide', 'Decide')}</span></th>
                        </tr></thead>
                        <tbody>
                            {overview.columns.map((c) => (
                                <tr key={`${c.tableId}:${c.column}`} data-register={`${c.tableId}:${c.column}`}>
                                    <td className={TD}>{c.table} · {c.name}</td>
                                    <td className={TD}>{kindText(c.kind, t)}</td>
                                    <td className={TD}>{originText(c, t)}</td>
                                    <td className={TD}>{[t('studio_privacy.register.you', 'You'), ...c.seenBy.map(roleName)].join(', ')}</td>
                                    <td className={TD}>{c.travelsTo.length ? c.travelsTo.join(', ') : '–'}</td>
                                    <td className={TD}>{retentionText(c, t)}</td>
                                    <td className={TD}>{(c.origin === 'marked' || c.origin === 'name') && c.tableKind === 'raw' ? (
                                        <Button size="sm" variant="ghost" disabled={disabled} busy={busy === `${c.tableId}:${c.column}`} onClick={() => decide(c.tableId, c.column, 'not_personal')}>{t('studio_privacy.register.not_personal', 'Not personal')}</Button>
                                    ) : null}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : <p className={MUTED}>{t('studio_privacy.register.empty', 'No column of this app is marked or recognised as personal.')}</p>}
            {decidable.length ? <ul className="flex flex-col gap-2">{decidable.map((x) => <ScanLine key={x.tableId} appId={appId} api={api} table={x} t={t} disabled={disabled} decide={decide} busy={busy} />)}</ul> : null}
            <NotKnown t={t} />
        </div>
    );
}
