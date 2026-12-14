import { Check, Clock, Loader2, X } from 'lucide-react';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Modal from '@/components/shared/Modal';
import toast from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorBodyRecord, messageOf } from '@/utils/caughtError';
import { errorText } from './errorText';
import { nOf } from '@/utils/plural';
import { goLiveApi } from '../tests/goLiveApi';
import { collabApi } from './collabApi';
import { PENDING_KEY } from './useWaitingCount';
import type { ModelSaveAnswers, PendingChange } from './collabApi';
import { announceDraftChanged } from './draftEvents';
import { partText, reasonTexts } from './partText';
import { changeLines } from './changeLines';
import { appPartTitle, changeSentence } from './changeWords';
import type { WordsContext } from './changeWords';
import type { NamedObjects } from './partText';
import type { AppDefinition } from '../inspector/appDefinition';
import { GoLiveSaveDialog } from '../tables/MigrationPreviewDialog';
import type { GoLiveSaveRefusal } from '../tables/MigrationPreviewDialog';

/**
 * The changes of builders that wait for the owner: one card per change, with its reasons in the
 * person's language. The owner confirms or turns one down. A confirm the check of the live app
 * refuses opens that check's questions (acknowledgements, the reason a name is gone; under `block`,
 * a request to a second person) and confirms again with the answers; values a new type cannot hold
 * are cleared only when the owner says so. The answers given to one change are kept and go with
 * every later confirm of it, so a change the check AND the conversion ask about is confirmed with
 * both. A reject asks why, and the builder is told. A line about a card goes when the list changes.
 */

;

/** The change as the owner was shown it (the server decides only that one). */
const seenOf = (change: PendingChange): string => change.updatedAt || change.createdAt || '';

const buttonClass = 'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-tertiary)] disabled:opacity-50 border-[var(--border-default)] text-[var(--text-primary)]';

/** What a refused confirm asks of the owner on one card. */
type Asked =
    | { kind: 'golive'; refusal: GoLiveSaveRefusal }
    | { kind: 'conversion' }
    | { kind: 'error'; text: string };

/** A refused confirm as what it asks: the check's questions, clearing values, or a plain line. */
function askedOf(err: unknown, t: TranslateFn): Asked {
    const body = errorBodyRecord(err);
    const code = typeof body?.code === 'string' ? body.code : '';
    if (code.startsWith('golive.') && body?.goLive && typeof body.goLive === 'object') {
        const model = body.model && typeof body.model === 'object' ? body.model as Record<string, unknown> : undefined;
        return { kind: 'golive', refusal: { code, sentence: typeof body.error === 'string' ? body.error : messageOf(err, ''), goLive: body.goLive as GoLiveSaveRefusal['goLive'], ...(model ? { model } : {}) } };
    }
    if (code === 'conversion_refused') return { kind: 'conversion' };
    return { kind: 'error', text: errorText(err, t, t('studio_builders.decide_failed', 'Could not decide this change.')) };
}

export interface WaitingChangesProps {
    appId: string;
    isOwner: boolean;
    nameOf: (userId: string | null) => string;
    definition: AppDefinition | null;
    tables: NamedObjects;
    t: TranslateFn;
}

export default function WaitingChanges({ appId, isOwner, nameOf, definition, tables, t }: WaitingChangesProps) {
    const qc = useQueryClient();
    const pending = useQuery({ queryKey: PENDING_KEY(appId), queryFn: () => collabApi.listPendingChanges(appId), enabled: !!appId, retry: false, staleTime: 10_000 });
    // A line about a card belongs to the list it was said about: a new list starts without lines.
    const [said, setSaid] = useState<{ list: unknown; lines: Record<string, Asked> }>({ list: null, lines: {} });
    const asked = said.list === pending.data ? said.lines : {};
    const setAsked = (next: (prev: Record<string, Asked>) => Record<string, Asked>) => setSaid((prev) => ({ list: pending.data, lines: next(prev.list === pending.data ? prev.lines : {}) }));
    const [rejecting, setRejecting] = useState<PendingChange | null>(null);
    // The owner's answers per change so far: every confirm of a change sends all of them.
    const [given, setGiven] = useState<Record<string, ModelSaveAnswers>>({});

    const done = (change: PendingChange, verdict: 'confirm' | 'reject') => {
        qc.invalidateQueries({ queryKey: PENDING_KEY(appId) });
        // A confirmed screen or action is in the draft now: the open editor takes it in.
        if (verdict === 'confirm' && change.target === 'definition') announceDraftChanged(appId);
        toast.success(verdict === 'confirm' ? t('studio_builders.confirmed', 'Change applied.') : t('studio_builders.rejected', 'Change turned down.'));
    };
    const confirm = useMutation({
        mutationFn: ({ change, answers }: { change: PendingChange; answers: ModelSaveAnswers }) => collabApi.confirmChange(appId, change.id, answers, seenOf(change)),
        onMutate: ({ change, answers }) => setGiven((prev) => ({ ...prev, [change.id]: answers })),
        onSuccess: (_res, { change }) => done(change, 'confirm'),
        onError: (err, { change }) => { if (!moved(err)) setAsked((prev) => ({ ...prev, [change.id]: askedOf(err, t) })); },
    });
    const reject = useMutation({
        mutationFn: ({ change, reason }: { change: PendingChange; reason: string }) => collabApi.rejectChange(appId, change.id, reason, seenOf(change)),
        onSuccess: (_res, { change }) => { setRejecting(null); done(change, 'reject'); },
        onError: (err, { change }) => { setRejecting(null); if (!moved(err)) setAsked((prev) => ({ ...prev, [change.id]: askedOf(err, t) })); },
    });
    // The builder added to the change since this list was read: said, and the list read again, so the owner sees it as it is now.
    const moved = (err: unknown): boolean => {
        if (errorBodyRecord(err)?.code !== 'change_moved') return false;
        toast.info(errorText(err, t, t('studio_builders.change_moved', 'The builder added to this change since you opened it. Look at it again before you decide.')));
        qc.invalidateQueries({ queryKey: PENDING_KEY(appId) });
        return true;
    };
    const busy = confirm.isPending || reject.isPending;
    const changes = pending.data?.changes ?? [];
    const golive = Object.entries(asked).find(([, a]) => a.kind === 'golive') as [string, Extract<Asked, { kind: 'golive' }>] | undefined;
    const goliveChange = golive ? changes.find((c) => c.id === golive[0]) ?? null : null;
    const clearAsked = (id: string) => setAsked((prev) => { const next = { ...prev }; delete next[id]; return next; });
    /** Confirm with everything answered for this change so far, and what is answered now. */
    const confirmWith = (change: PendingChange, more: ModelSaveAnswers) => confirm.mutate({ change, answers: { ...given[change.id], ...more } });
    const askSecond = async (keys: string[]) => {
        try {
            await goLiveApi.askSecondPerson(appId, keys, golive?.[1].refusal.model);
            toast.success(t('studio_tests.golive_ask_sent', 'The other builders of this app are asked to acknowledge.'));
        } catch (err) {
            toast.error(errorText(err, t, t('studio_tests.golive_ask_failed', 'Could not ask a second person.')));
        }
    };

    return (
        <>
            <WaitingHeading count={isOwner ? changes.length : 0} t={t} />
            {changes.length === 0 ? (
                <p className="text-xs text-[var(--text-tertiary)]">{t('studio_builders.none_waiting', 'Nothing waits for the owner.')}</p>
            ) : (
                <ul className="flex flex-col gap-2" aria-label={t('studio_builders.waiting_list', 'Changes that wait for the owner')}>
                    {changes.map((c) => (
                        <ChangeCard key={c.id} change={c} label={cardTitle(c, { t, definition, objects: tables })} by={nameOf(c.createdBy)} isOwner={isOwner} busy={busy} asked={asked[c.id]} t={t}
                            words={{ t, definition, objects: tables }}
                            onReject={() => setRejecting(c)} onConfirm={(answers) => confirmWith(c, answers)} />
                    ))}
                </ul>
            )}
            <GoLiveSaveDialog
                key={`confirm:${golive?.[0] ?? ''}`}
                refusal={golive && goliveChange ? golive[1].refusal : null}
                saving={confirm.isPending}
                // Not an edit of the owner's own: the choice is to confirm the builder's change, or not yet.
                labels={{ back: t('studio_builders.cancel', 'Cancel'), save: t('studio_builders.confirm', 'Confirm') }}
                onCancel={() => { if (golive) clearAsked(golive[0]); }}
                onAskSecondPerson={(keys) => { void askSecond(keys); }}
                onSave={(answers) => {
                    if (!goliveChange) return;
                    confirmWith(goliveChange, { goLiveAcks: answers.goLiveAcks, removedNameReasons: answers.removedNameReasons });
                }}
            />
            <RejectDialog key={`reject:${rejecting?.id ?? ''}`} change={rejecting} busy={reject.isPending} t={t}
                onCancel={() => setRejecting(null)} onReject={(reason) => { if (rejecting) reject.mutate({ change: rejecting, reason }); }} />
        </>
    );
}

/** A card's title: the part by its name; a change of the app's settings by the kind of setting it changes. */
function cardTitle(c: PendingChange, ctx: WordsContext): string {
    const general = partText(c.part, ctx.definition, ctx.objects, ctx.t);
    if (c.part !== 'app' || c.current === undefined || c.content === null || c.content === undefined) return general;
    return appPartTitle(changeLines(c.current, c.content), ctx.t) ?? general;
}

/** The heading of the list; for the owner, how many changes wait for them. */
function WaitingHeading({ count, t }: { count: number; t: TranslateFn }) {
    return (
        <h4 className="inline-flex items-center gap-1.5 pt-1 text-xs font-semibold text-[var(--text-secondary)]">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {t('studio_builders.waiting', 'Waiting for the owner')}
            {count ? (
                <span className="rounded-full border border-[var(--accent-primary)] px-1.5 text-[10px] font-medium text-[var(--accent-primary)]" data-testid="waiting-badge">
                    {nOf(t, 'studio_builders.waiting_badge', count, '{count} waiting for you', '{count} waiting for you')}
                </span>
            ) : null}
        </h4>
    );
}

interface ChangeCardProps {
    change: PendingChange;
    label: string;
    by: string;
    isOwner: boolean;
    busy: boolean;
    asked: Asked | undefined;
    t: TranslateFn;
    words: WordsContext;
    onReject: () => void;
    onConfirm: (answers: ModelSaveAnswers) => void;
}

/** One change that waits: what, by whom, why, what a refused confirm asks, and the owner's choice. */
function ChangeCard({ change: c, label, by, isOwner, busy, asked, t, words, onReject, onConfirm }: ChangeCardProps) {
    return (
        <li className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-default)] px-3 py-2" data-testid="held-change">
            <div className="text-sm font-medium text-[var(--text-primary)]">{label}</div>
            <div className="text-[11px] text-[var(--text-tertiary)]">
                {t('studio_builders.by_whom', 'By {name}', { name: by })}
                {/* The time of the builder's last save of it: a later save of the part joins the change that waits. */}
                {(c.updatedAt || c.createdAt) ? ` · ${new Date(String(c.updatedAt || c.createdAt)).toLocaleString()}` : ''}
            </div>
            <ul className="list-disc pl-4 text-xs text-[var(--text-secondary)]">
                {reasonTexts(t, c.reasons, c.reasonMsgs).map((r) => <li key={r}>{r}</li>)}
            </ul>
            {isOwner ? <WhatChanges change={c} words={words} /> : null}
            <CardAsked asked={asked} busy={busy} t={t} onClear={() => onConfirm({ onUnconvertible: 'clear' })} />
            {isOwner ? (
                <div className="flex justify-end gap-2">
                    <button type="button" className={buttonClass} disabled={busy} onClick={onReject}>
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('studio_builders.reject', 'Reject')}
                    </button>
                    <button type="button" className={buttonClass} disabled={busy} onClick={() => onConfirm({})}>
                        <Check className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                        {t('studio_builders.confirm', 'Confirm')}
                    </button>
                </div>
            ) : null}
        </li>
    );
}

const MAX_LINES = 12;

/** What the change does to the part as it is stored: a sentence per change, the builder's values as plain text in quotes. */
function WhatChanges({ change, words }: { change: PendingChange; words: WordsContext }) {
    const { t } = words;
    if (change.current === undefined) return null;
    if (change.content === null || change.content === undefined) {
        return <p className="text-xs text-[var(--text-primary)]" data-testid="change-lines">{t('studio_builders.change_part_removed', 'The whole part is removed.')}</p>;
    }
    const lines = changeLines(change.current, change.content);
    return (
        <div className="flex flex-col gap-0.5 text-xs" data-testid="change-lines">
            <span className="font-medium text-[var(--text-secondary)]">{t('studio_builders.change_lines', 'What changes')}</span>
            {change.current === null ? <span className="text-[var(--text-tertiary)]">{t('studio_builders.change_part_new', 'New: nothing of this part is stored yet.')}</span> : null}
            <ul className="flex flex-col gap-0.5 pl-1 text-[var(--text-primary)]">
                {lines.slice(0, MAX_LINES).map((l) => (
                    <li key={`${l.kind}:${l.path}`} className="break-words">{changeSentence(l, words)}</li>
                ))}
            </ul>
            {lines.length > MAX_LINES ? <span className="text-[var(--text-tertiary)]">{t('studio_builders.change_lines_more', 'And {count} more changes.', { count: lines.length - MAX_LINES })}</span> : null}
        </div>
    );
}

/** What a refused confirm asks on its card: clearing values a new type cannot hold, or why it failed. */
function CardAsked({ asked, busy, t, onClear }: { asked: Asked | undefined; busy: boolean; t: TranslateFn; onClear: () => void }) {
    if (!asked || asked.kind === 'golive') return null;
    if (asked.kind === 'error') return <p role="alert" className="text-xs text-[var(--text-primary)]">{asked.text}</p>;
    return (
        <div className="flex flex-col gap-1.5 text-xs text-[var(--text-secondary)]" role="alert">
            <p>{t('studio_builders.conversion_line', 'Some stored values cannot be converted to the new type. Confirming clears them: those cells become empty, every other value is converted.')}</p>
            <div className="flex justify-end">
                <button type="button" className={buttonClass} disabled={busy} onClick={onClear}>
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                    {t('studio_builders.confirm_clear', 'Clear them and confirm')}
                </button>
            </div>
        </div>
    );
}

interface RejectDialogProps { change: PendingChange | null; busy: boolean; t: TranslateFn; onCancel: () => void; onReject: (reason: string) => void }

/** Turning a change down asks why, and needs an answer: the builder reads the reason in their notification. */
function RejectDialog({ change, busy, t, onCancel, onReject }: RejectDialogProps) {
    const [reason, setReason] = useState('');
    const given = reason.trim().length > 0;
    const footer = (
        <div className="flex justify-end gap-2">
            <button type="button" onClick={onCancel} disabled={busy} className="rounded-md border px-3 py-1.5 text-sm border-[var(--border-default)] text-[var(--text-secondary)] disabled:opacity-50">
                {t('studio_builders.cancel', 'Cancel')}
            </button>
            <button type="button" onClick={() => onReject(reason)} disabled={busy || !given}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] disabled:opacity-50">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                {t('studio_builders.reject_confirm', 'Turn down')}
            </button>
        </div>
    );
    return (
        <Modal open={!!change} onClose={() => { if (!busy) onCancel(); }} size="sm" footer={footer}
            title={t('studio_builders.reject_title', 'Turn this change down?')} disableBackdropClose={busy} disableEscapeClose={busy}>
            <label className="flex flex-col gap-1.5 text-sm text-[var(--text-secondary)]">
                {t('studio_builders.reject_reason', 'Why? The builder reads this with the news that the change was turned down.')}
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3}
                    className="rounded border px-2 py-1 text-sm [background:var(--bg-primary)] [border-color:var(--border-default)] [color:var(--text-primary)]!" />
            </label>
        </Modal>
    );
}
