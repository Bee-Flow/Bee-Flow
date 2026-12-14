/**
 * "Drafts", in the history of a task that starts on a mail (./CoworkTaskHistory.tsx): the drafts its runs left in the
 * mailbox, newest first, each with its subject, when, what became of it and a link that opens it in Outlook, and the
 * pilot's counts above them (GET /api/cowork/:id/mail-drafts, server/usecases/coworkMailDrafts.mts).
 *
 * Below them: try the task with an example mail (./MailDraftTry.tsx), and copy it for the next label.
 *
 * Nothing of the mail or the draft is shown but the subject: the text stays in the mailbox. Figures the draft names
 * that the mail does not contain are listed as "check", because a person sends the draft under their own name.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import type { CoworkItem } from '@/api/cowork.types';
import MailDraftSetup from '../MailDraftSetup';
import { useDraftMailbox } from '../useDraftMailbox';
import { copyOf } from '../mailDraftSetupModel';
import useCoworkList from '../useCoworkList';
import MailDraftTry from './MailDraftTry';
import { fullTimestamp } from '../coworkFormat';
import { BTN_LINK, Failure, META, TAG_PLAIN } from './taskUi';
import type { TranslateFn } from '@/hooks/useTranslation';

type Status = 'waiting' | 'sent_unchanged' | 'sent_edited' | 'gone';

interface MailDraftRow {
    runId: string;
    startedAt: string | null;
    subject: string | null;
    webLink: string | null;
    inThread: boolean;
    unverified: string[];
    status: Status;
}

export interface MailDraftOverview {
    drafts: MailDraftRow[];
    totals: { drafts: number; waiting: number; sentUnchanged: number; sentEdited: number; gone: number; withFiguresToCheck: number };
}

function useMailDrafts(coworkId: string, enabled: boolean) {
    return useQuery<MailDraftOverview, Error>({
        queryKey: ['cowork', 'mail-drafts', coworkId],
        enabled,
        staleTime: 60_000,
        retry: false,
        queryFn: () => apiJson<'GET /api/cowork/{id}/mail-drafts', MailDraftOverview>('GET /api/cowork/{id}/mail-drafts', { params: { id: coworkId } }),
    });
}

function statusWords(status: Status, t: TranslateFn): string {
    if (status === 'sent_unchanged') return t('cowork_task.drafts.sent_unchanged', 'Sent as written');
    if (status === 'sent_edited') return t('cowork_task.drafts.sent_edited', 'Sent after changes');
    if (status === 'gone') return t('cowork_task.drafts.gone', 'No longer in Drafts');
    return t('cowork_task.drafts.waiting', 'In Drafts');
}

/** "12 drafts · 7 sent as written · 3 sent after changes · 1 no longer in Drafts · 1 in Drafts", leaving out the zeros. */
export function totalsLine(totals: MailDraftOverview['totals'], t: TranslateFn): string {
    const parts = [t('cowork_task.drafts.count', '{count} drafts', { count: totals.drafts })];
    if (totals.sentUnchanged) parts.push(t('cowork_task.drafts.count_unchanged', '{count} sent as written', { count: totals.sentUnchanged }));
    if (totals.sentEdited) parts.push(t('cowork_task.drafts.count_edited', '{count} sent after changes', { count: totals.sentEdited }));
    if (totals.gone) parts.push(t('cowork_task.drafts.count_gone', '{count} no longer in Drafts', { count: totals.gone }));
    if (totals.waiting) parts.push(t('cowork_task.drafts.count_waiting', '{count} in Drafts', { count: totals.waiting }));
    return parts.join(' · ');
}

function DraftRow({ row, t }: { row: MailDraftRow; t: TranslateFn }) {
    return (
        <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 border-t first:border-t-0 border-[var(--border-subtle)] text-[14px]" data-testid="cowork-task-draft">
            <span className="basis-[96px] flex-shrink-0 tabular-nums text-[var(--text-tertiary)]">{row.startedAt ? fullTimestamp(row.startedAt, t) : ''}</span>
            <span className="flex-1 basis-[200px] min-w-0 break-words">{row.subject || t('cowork_task.drafts.no_subject', '(no subject)')}</span>
            <span className={TAG_PLAIN}>{statusWords(row.status, t)}</span>
            {row.unverified.length > 0 && (
                <span className="basis-full text-[13px] text-[var(--warning-ink)]" data-testid="cowork-task-draft-check">
                    {t('cowork_task.drafts.check', 'Check: {figures} (not in the mail)', { figures: row.unverified.join(', ') })}
                </span>
            )}
            {row.status === 'waiting' && row.webLink && (
                <a className={BTN_LINK} href={row.webLink} target="_blank" rel="noopener noreferrer">{t('cowork_task.drafts.open', 'Open in Outlook')}</a>
            )}
        </li>
    );
}

type CopySource = Pick<CoworkItem, 'id' | 'title' | 'agentId' | 'prompt' | 'trigger'>;

/** "Copy for another label": the same agent, instructions and selection as a new task, for the next label. */
function CopyForLabel({ item, t }: { item: CopySource; t: TranslateFn }) {
    const [open, setOpen] = useState(false);
    const [made, setMade] = useState<string | null>(null);
    const items = useCoworkList().data?.items ?? [];
    const mailbox = useDraftMailbox();
    if (open) {
        return <MailDraftSetup initial={copyOf(item, t)} items={items} onCancel={() => setOpen(false)}
            onCreated={(copy) => { setOpen(false); setMade(copy.title); }} />;
    }
    if (item.trigger?.provider !== 'msgraph' || !mailbox.providers.length) return null;
    return (
        <div>
            <button type="button" className={BTN_LINK} onClick={() => setOpen(true)} data-testid="cowork-task-drafts-copy">
                {t('cowork_task.drafts.copy', 'Copy for another label')}
            </button>
            {made && <p role="status" className={META}>{t('cowork_task.drafts.copied', '“{title}” is set up. You find it among your assignments.', { title: made })}</p>}
        </div>
    );
}

export default function CoworkTaskDrafts({ item, t }: { item: CopySource; t: TranslateFn }) {
    const drafts = useMailDrafts(item.id, true);
    if (drafts.isPending) return <p role="status" className={META}>{t('cowork_pages.loading', 'Loading…')}</p>;
    if (drafts.isError) return <Failure error={drafts.error} t={t} />;
    const { drafts: rows, totals } = drafts.data;
    if (rows.length === 0) {
        return <>
            <p className={META}>{t('cowork_task.drafts.empty', 'No drafts yet. They appear here once a mail has started this assignment.')}</p>
            <MailDraftTry coworkId={item.id} t={t} />
            <CopyForLabel item={item} t={t} />
        </>;
    }
    return (
        <>
            <p className="text-[14px]" data-testid="cowork-task-drafts-totals">{totalsLine(totals, t)}</p>
            <ul className="list-none m-0 p-0">
                {rows.map(row => <DraftRow key={row.runId} row={row} t={t} />)}
            </ul>
            <p className={META}>{t('cowork_task.drafts.hint', 'What became of a draft is checked in Outlook when you open this list. A draft is only ever sent by a person.')}</p>
            <MailDraftTry coworkId={item.id} t={t} />
            <CopyForLabel item={item} t={t} />
        </>
    );
}
