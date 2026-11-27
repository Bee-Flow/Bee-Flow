/**
 * "Let Bee fill in from a source" on the fill-in form (FRONTEND-REDESIGN 5.5):
 * the person picks a meeting or another document, Bee reads it
 * (POST /api/studio-documents/:id/values/propose) and proposes a value for
 * each empty field it found there. Nothing is filled in yet: each proposal is
 * shown at its field, marked "Proposed", until the person confirms it (then it
 * is saved as if typed) or skips it. "Confirm all" takes every one at once.
 */
import { useState, type ReactNode } from 'react';
import { CalendarDays, FileText, Sparkles } from 'lucide-react';

import { useTranscriptionsQuery } from '@/api/queries/meetingLibrary';
import { useMyDocumentsQuery } from '@/api/queries/projectContent';
import useTranslation from '@/hooks/useTranslation';
import { proposeFromSource, type FillProposal, type FillProposals, type FillSourceKind } from '@/api/templateFillProposeApi';
import { messageOf } from '@/utils/caughtError';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { Tag } from '@/ui/Tag';

type SourceKind = FillSourceKind;
type SourceProposals = FillProposals;

/** What Bee proposed and the person has not confirmed or skipped yet. */
export function useSourceProposals() {
    const [result, setResult] = useState<SourceProposals | null>(null);
    const open: FillProposal[] = result?.proposals ?? [];
    const valueOf = (fieldKey: string): FillProposal | undefined => open.find((x) => x.key === fieldKey);
    const drop = (fieldKey: string) => setResult((r) => (r ? { ...r, proposals: r.proposals.filter((x) => x.key !== fieldKey) } : r));
    return { result, open, valueOf, setResult, drop, clear: () => setResult(null) };
}
export type SourceProposalsState = ReturnType<typeof useSourceProposals>;

/** A proposed value in words: a list as its rows, yes or no, a date or a number as written. */
export function describeValue(value: unknown, t: ReturnType<typeof useTranslation>['t']): string {
    if (typeof value === 'boolean') return value ? t('doc_redesign.fill.yes', 'Yes') : t('doc_redesign.fill.no', 'No');
    if (Array.isArray(value)) {
        const rows = value.map((r) => (r && typeof r === 'object' ? Object.values(r as Record<string, unknown>).map(String).join(' – ') : String(r)));
        return rows.join('; ');
    }
    return String(value ?? '');
}

interface SourceItem { id: string; name: string }

function useSourceItems(kind: SourceKind, open: boolean, documentId: string): { items: SourceItem[]; loading: boolean } {
    const { t } = useTranslation();
    const meetings = useTranscriptionsQuery(open && kind === 'meeting');
    const documents = useMyDocumentsQuery(open && kind === 'document');
    if (kind === 'meeting') {
        const rows = (meetings.data || []) as Array<{ id: string; title?: string | null; status?: string }>;
        return { items: rows.filter((m) => m.status !== 'processing').map((m) => ({ id: m.id, name: m.title || t('doc_redesign.fill.untitled_meeting', 'Meeting without a title') })), loading: meetings.isPending };
    }
    const rows = documents.data || [];
    return { items: rows.filter((d) => d.id !== documentId && d.docType !== 'spreadsheet').map((d) => ({ id: d.id, name: d.name })), loading: documents.isPending };
}

/** The button and the dialog in which the person picks what Bee reads. */
export function FillFromSourceButton({ documentId, onProposals }: { documentId: string; onProposals: (result: SourceProposals) => void }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [kind, setKind] = useState<SourceKind>('meeting');
    const [chosen, setChosen] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const { items, loading } = useSourceItems(kind, open, documentId);
    const read = async () => {
        if (!chosen) return;
        setBusy(true);
        setError(null);
        try {
            const out = await proposeFromSource(documentId, { kind, id: chosen });
            onProposals(out);
            setOpen(false);
        } catch (e) {
            setError(messageOf(e, t('doc_redesign.fill.failed', 'Bee could not read it. Please try again.')));
        } finally {
            setBusy(false);
        }
    };
    return (
        <>
            <Button size="sm" icon={Sparkles} onClick={() => { setChosen(null); setError(null); setOpen(true); }} className="self-start" data-testid="fill-from-source">
                {t('doc_redesign.fill.button', 'Let Bee fill in from a source')}
            </Button>
            <Dialog open={open} onClose={() => setOpen(false)} title={t('doc_redesign.fill.title', 'Let Bee fill in from a source')}
                description={t('doc_redesign.fill.description', 'Bee reads what you choose and proposes values for the empty fields. You confirm each one.')}
                primary={{ label: t('doc_redesign.fill.read', 'Let Bee read it'), onClick: () => { void read(); }, busy, disabled: !chosen }}>
                <div className="flex flex-col gap-3">
                    <SegmentedControl label={t('doc_redesign.fill.kind', 'What Bee reads')} value={kind} onChange={(k) => { setKind(k); setChosen(null); }}
                        options={[{ id: 'meeting', label: t('doc_redesign.fill.meeting', 'A meeting'), icon: CalendarDays }, { id: 'document', label: t('doc_redesign.fill.document', 'A document'), icon: FileText }]} />
                    <fieldset className="m-0 flex max-h-64 flex-col gap-1 overflow-y-auto border-0 p-0" aria-label={t('doc_redesign.fill.choose', 'Choose the source')} data-testid="fill-source-list">
                        {loading && <p className="m-0 text-[var(--ui-text-muted)]" role="status">{t('doc_redesign.fill.loading', 'Loading…')}</p>}
                        {!loading && items.length === 0 && (
                            <p className="m-0 text-[var(--ui-text-muted)]">{kind === 'meeting' ? t('doc_redesign.fill.no_meetings', 'There are no meetings you can open yet.') : t('doc_redesign.fill.no_documents', 'There are no other documents you can open yet.')}</p>
                        )}
                        {items.map((item) => (
                            <label key={item.id} className="flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-subtle)]">
                                <input type="radio" name="fill-source" checked={chosen === item.id} onChange={() => setChosen(item.id)} />
                                <span className="truncate">{item.name}</span>
                            </label>
                        ))}
                    </fieldset>
                    {error && <p role="alert" className="m-0 text-[var(--ui-danger)]">{error}</p>}
                </div>
            </Dialog>
        </>
    );
}

/** Above the fields while proposals wait: where they came from, Confirm all, and Discard. */
export function ProposalsBar({ state, onConfirmAll }: { state: SourceProposalsState; onConfirmAll: () => void }) {
    const { t } = useTranslation();
    if (!state.result) return null;
    const count = state.open.length;
    return (
        <div role="status" className="flex flex-col gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3" data-testid="fill-proposals-bar">
            <p className="m-0 text-[var(--ui-text)]">
                {count === 0
                    ? t('doc_redesign.fill.none_found', 'Bee found no values for the empty fields in "{name}".', { name: state.result.source.name })
                    : t('doc_redesign.fill.found', 'Bee proposes {count} values from "{name}". Check each one, then confirm it.', { count, name: state.result.source.name })}
            </p>
            <div className="flex flex-wrap gap-2">
                {count > 0 && <Button size="sm" variant="primary" onClick={onConfirmAll} data-testid="fill-confirm-all">{t('doc_redesign.fill.confirm_all', 'Confirm all')}</Button>}
                <Button size="sm" variant="ghost" onClick={state.clear}>{count > 0 ? t('doc_redesign.fill.discard', 'Discard the proposals') : t('doc_redesign.fill.close', 'Close')}</Button>
            </div>
        </div>
    );
}

/** At a field: the value Bee proposes, marked as such, to confirm or skip. */
export function ProposedValue({ fieldKey, value, onConfirm, onSkip }: { fieldKey: string; value: unknown; onConfirm: () => void; onSkip: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1.5 rounded-[var(--ui-radius-md)] border border-dashed border-[var(--ui-border-strong)] px-3 py-2" data-testid={`fill-proposed-${fieldKey}`}>
            <div className="flex items-center gap-2">
                <Tag label={t('doc_redesign.fill.proposed', 'Proposed')} />
                <span className="min-w-0 flex-1 break-words text-[var(--ui-text)]">{describeValue(value, t)}</span>
            </div>
            <div className="flex gap-2">
                <Button size="sm" onClick={onConfirm}>{t('doc_redesign.fill.confirm', 'Confirm')}</Button>
                <Button size="sm" variant="ghost" onClick={onSkip}>{t('doc_redesign.fill.skip', 'Skip')}</Button>
            </div>
        </div>
    );
}

/** A field's adornment with Bee's proposal on top of what the form already shows there. */
export function withProposal(
    below: ReactNode, fieldKey: string, state: SourceProposalsState, onChange: (key: string, value: unknown) => void,
): ReactNode {
    const proposal = state.valueOf(fieldKey);
    if (!proposal) return below;
    return (
        <>
            <ProposedValue fieldKey={fieldKey} value={proposal.value}
                onConfirm={() => { onChange(fieldKey, proposal.value); state.drop(fieldKey); }} onSkip={() => state.drop(fieldKey)} />
            {below}
        </>
    );
}
