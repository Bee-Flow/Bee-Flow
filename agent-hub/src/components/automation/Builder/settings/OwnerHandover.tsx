import { useState } from 'react';
import { useOwnerPreflight, type DependencyCheck, type OwnershipReport } from '@/api/queries/automation/ownership';
import type { Share } from '@/api/queries/automation/people';
import { useTranslation } from '@/hooks/useTranslation';
import { LINK_BTN, SECONDARY_BTN, SELECT } from './settingsUi';

interface Props {
    automationId: string;
    revision?: string;
    open: boolean;
    onToggle: () => void;
    editors: Share[];
    busy: boolean;
    onTransfer: (userId: string, expectedRevision: string) => void;
}

function Verdict({ check }: { check: DependencyCheck }) {
    const { t } = useTranslation();
    const label = {
        event: t('automation_handover.event', 'App trigger'),
        action: t('automation_handover.action', 'App action'),
        http: t('automation_handover.http', 'HTTP credential'),
        agent: t('automation_handover.agent', 'Agent'),
        block: t('automation_handover.block', 'Reusable Step'),
    };
    const result = {
        available: t('automation_handover.available', 'Available'),
        missing: t('automation_handover.missing', 'Unavailable for this person'),
        previous_owner: t('automation_handover.previous_owner', 'Still uses the current owner’s credential'),
        unknown: t('automation_handover.unknown', 'Check manually'),
    };
    return (
        <li className="flex items-start gap-2 justify-between py-1">
            <span className="min-w-0 break-words">{label[check.kind]} · {check.step}</span>
            <strong className={check.status === 'available' ? 'font-normal' : 'font-semibold text-right'}>
                {result[check.status]}
            </strong>
        </li>
    );
}

function Report({ report }: { report: OwnershipReport }) {
    const { t } = useTranslation();
    return (
        <section>
            <h4 className="font-semibold">{report.live
                ? t('automation_handover.live_check', 'Published version')
                : t('automation_handover.draft_check', 'Saved draft')}</h4>
            {report.callerConnections && (
                <p className="text-[var(--text-secondary)]">
                    {t('automation_handover.caller', 'Scheduled and automatic starts use the owner’s connections. Other people still start with their own.')}
                </p>
            )}
            {report.checks.length ? (
                <ul className="divide-y divide-[var(--border-default)]">
                    {report.checks.map((check, index) => <Verdict key={index} check={check} />)}
                </ul>
            ) : <p>{t('automation_handover.no_checks', 'No app connections, saved HTTP credentials or agents to check.')}</p>}
        </section>
    );
}

type TransferProps = Omit<Props, 'open' | 'onToggle'>;

function reviewState(review: ReturnType<typeof useOwnerPreflight>, reviewed: number | null) {
    const risks = review.data?.reports.some(report => report.checks.some(c => c.status !== 'available'));
    return { risks, acknowledged: !risks || reviewed === review.dataUpdatedAt };
}

function Transfer({ automationId, revision, editors, busy, onTransfer }: TransferProps) {
    const { t } = useTranslation();
    const [selected, setSelected] = useState('');
    const [reviewed, setReviewed] = useState<number | null>(null);
    const userId = editors.some(editor => editor.principalId === selected) ? selected : '';
    const review = useOwnerPreflight(automationId, userId, revision);
    const ready = !!userId && !review.isFetching && review.isSuccess;
    const { risks, acknowledged } = reviewState(review, reviewed);
    const canSubmit = ready && !busy && acknowledged;
    const transfer = () => {
        if (canSubmit) onTransfer(userId, review.data.revision);
    };
    return (
        <div className="flex flex-col gap-2 px-3 py-2.5 rounded-lg bg-[var(--bg-secondary)]">
            <p className="text-[var(--text-secondary)]">
                {t('automation_handover.inspect', 'Check the next owner’s access before transferring. This does not run any steps or move credentials.')}
            </p>
            <select
                aria-label={t('automations.sharing.transfer_to', 'New owner')}
                value={userId} disabled={busy}
                onChange={e => { setSelected(e.target.value); setReviewed(null); }}
                className={SELECT}
            >
                <option value="">{t('automations.sharing.transfer_pick', 'Choose the new owner…')}</option>
                {editors.map(s => <option key={s.principalId} value={s.principalId}>{s.name}</option>)}
            </select>
            {userId && review.isFetching && <span role="status">{t('automation_handover.checking', 'Checking access…')}</span>}
            {userId && review.isError && (
                <div role="alert">
                    {t('automation_handover.check_failed', 'Could not verify access. Review the current editor list and try again.')}
                    <button type="button" className={LINK_BTN} onClick={() => void review.refetch()} disabled={review.isFetching}>
                        {t('automation_handover.retry', 'Try again')}
                    </button>
                </div>
            )}
            {ready && review.data.reports.map(report => <Report key={String(report.live)} report={report} />)}
            {ready && risks && (
                <label className="flex gap-2 items-start">
                    <input type="checkbox" checked={reviewed === review.dataUpdatedAt} disabled={busy}
                        onChange={e => setReviewed(e.target.checked ? review.dataUpdatedAt : null)} />
                    {t('automation_handover.acknowledge', 'I understand that runs may fail. I will check the flagged steps with the new owner.')}
                </label>
            )}
            <button type="button" disabled={!canSubmit} onClick={transfer} className={`${SECONDARY_BTN} self-end`}>
                {t('automations.sharing.transfer', 'Make owner')}
            </button>
        </div>
    );
}

export default function OwnerHandover({ open, onToggle, ...props }: Props) {
    const { t } = useTranslation();
    return (
        <>
            <button type="button" disabled={props.busy} onClick={onToggle} aria-expanded={open} className={`${LINK_BTN} self-start text-[var(--text-secondary)]`}>
                {t('automation_agent_calls.make_owner', 'Make someone else the owner')}
            </button>
            {open && (props.editors.length
                ? <Transfer key={props.revision} {...props} />
                : <p>{t('automations.sharing.transfer_none', 'Give someone "Can edit" first. Then you can make them the owner, and steps run as them.')}</p>)}
        </>
    );
}
