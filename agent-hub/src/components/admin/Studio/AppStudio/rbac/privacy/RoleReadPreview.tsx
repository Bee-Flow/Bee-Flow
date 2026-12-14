import { useRef, useState } from 'react';
import { EyeOff, ListFilter, LockKeyhole, ShieldCheck } from 'lucide-react';
import { privacyApi, type PrivacyApi, type ViewAsAnswer, type ViewAsTable } from '@/api/studioWarehousePrivacy';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { mayDo, type WithRights } from '../../collab/buildRights';
import { viewAsText } from './privacyWords';

interface Props {
    app: WithRights & { id: string };
    role: string;
    name: string;
    onAccess: () => void;
    api?: Pick<PrivacyApi, 'viewAs'>;
}

function TableResult({ row }: { row: ViewAsTable }) {
    const { t } = useTranslation();
    const Icon = !row.readable ? LockKeyhole : row.personal || row.note || row.rows !== row.total ? ListFilter : ShieldCheck;
    const count = row.personal ? t('studio_workspace.role_person', 'Depends on the person') : viewAsText(row, t);
    return (
        <li className="flex items-start gap-3 px-3 py-3" data-table={row.tableId}>
            <Icon size={16} aria-hidden className="mt-0.5 shrink-0 text-[var(--ui-text-muted)]" />
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <strong className="break-all text-sm font-medium">{row.name}</strong>
                    <span className="text-sm tabular-nums text-[var(--text-secondary)]">{count}</span>
                </div>
                {row.readable && row.hidden.length > 0 && <p className="mt-2 flex items-start gap-2 text-xs text-[var(--text-secondary)]">
                    <EyeOff size={14} aria-hidden className="shrink-0" />
                    <span className="break-all">{t('studio_workspace.role_hidden', 'Hidden columns · {names}', { names: row.hidden.join(', ') })}</span>
                </p>}
            </div>
        </li>
    );
}

function Counts({ answer }: { answer: ViewAsAnswer }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3">
            <p className="text-sm text-[var(--text-secondary)]">
                {t('studio_workspace.role_counts', 'Counts use saved access rules. The editor preview still shows your own data.')}
            </p>
            {answer.tables.length === 0 && <p className="text-sm">{t('studio_workspace.role_empty', 'This app has no tables yet.')}</p>}
            <ul className="divide-y divide-[var(--ui-border)] rounded-xl border border-[var(--ui-border)]">
                {answer.tables.map((row) => <TableResult key={row.tableId} row={row} />)}
            </ul>
            {answer.tables.some((row) => row.personal) && <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_workspace.role_choose', 'Select a person in Access and privacy to check rules that depend on the viewer.')}
            </p>}
        </div>
    );
}

/** Read the saved role on demand. The owner-only API counts rows without returning any values.
 * Remount on a role change, even while a count for the previous role is still pending. */
export default function RoleReadPreview({ app, role, name, onAccess, api = privacyApi }: Props) {
    const { t } = useTranslation();
    const request = useRef(0);
    const [open, show] = useState(false);
    const [answer, setAnswer] = useState<ViewAsAnswer | 'pending' | 'failed'>('pending');
    if (app.buildRole === 'builder' || !mayDo(app, 'sources') || !app.id) return null;
    const check = async () => {
        const id = ++request.current;
        setAnswer('pending');
        show(true);
        try {
            const result = await api.viewAs(app.id, { role });
            if (request.current === id) setAnswer(result.role === role && !result.member ? result : 'failed');
        } catch { if (request.current === id) setAnswer('failed'); }
    };
    const close = () => { request.current++; show(false); };
    const access = () => { close(); onAccess(); };
    return (
        <>
            <Button icon={ShieldCheck} size="sm" onClick={check}>
                {t('studio_workspace.role_check', 'Check data access')}
            </Button>
            {open && <Modal open onClose={close} size="md" title={t('studio_workspace.role_title', 'Data access for {role}', { role: name })}
                footer={<div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={close}>{t('studio_warehouse.wizard.close', 'Close')}</Button>
                    <Button variant="primary" size="sm" onClick={access}>{t('studio_privacy.tab', 'Access and privacy')}</Button>
                </div>}>
                {answer === 'pending' ? <p role="status">{t('studio_workspace.role_pending', 'Counting visible rows…')}</p> :
                    answer === 'failed' ? <p role="alert">{t('studio_workspace.role_failed', 'The count is unavailable. Check that the role and tables have been saved and try again.')}</p> :
                        <Counts answer={answer} />}
            </Modal>}
        </>
    );
}
