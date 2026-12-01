/**
 * What a proposal of Cowork's own would change, in plain words: the steps that change, what the plan may newly do (the
 * server's `widens` sentences), and how it did on the past runs. Presentation only; ./CoworkRepair.tsx and
 * ./CoworkPlanOffer.tsx decide when it shows and what can be done with it.
 */
import { replayLine } from './coworkProposalModel';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { CoworkProposal, ProposalChange, ProposalText } from '@/api/coworkProposals';

const LABEL = 'text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]';
const CHANGE_FALLBACK: Record<ProposalChange['change'], string> = { added: 'New', changed: 'Changed', removed: 'Removed' };

/** One line of a changed text: kept, gone or new. */
export interface TextLine { line: string; mark: 'same' | 'gone' | 'new' }

/** A changed text line by line, as its owner reads it: what stays, what goes (struck out) and what comes. */
export function textLines({ before, after }: ProposalText): TextLine[] {
    const was = before.split('\n');
    const now = after.split('\n');
    const kept = new Set(was.filter((line) => now.includes(line)));
    const out: TextLine[] = [];
    let i = 0;
    for (const line of now) {
        // The lines that went, where they stood: before the next line that stays.
        while (i < was.length && !kept.has(was[i])) out.push({ line: was[i++], mark: 'gone' });
        if (kept.has(line)) { out.push({ line, mark: 'same' }); if (was[i] === line) i += 1; } else out.push({ line, mark: 'new' });
    }
    while (i < was.length) { if (!kept.has(was[i])) out.push({ line: was[i], mark: 'gone' }); i += 1; }
    return out.filter((l) => l.line.trim() || l.mark === 'same');
}

const LINE_CLASS: Record<TextLine['mark'], string> = {
    same: 'text-[var(--text-secondary)]',
    gone: 'text-[var(--error-ink)] line-through decoration-[var(--error-ink)]',
    new: 'text-[var(--success-ink)] font-medium',
};
const LINE_SIGN: Record<TextLine['mark'], string> = { same: ' ', gone: '−', new: '+' };

function TextChange({ text, t }: { text: ProposalText; t: TranslateFn }) {
    return (
        <div className="mt-1 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-[12.5px] leading-5" data-testid="cowork-proposal-text">
            <span className="sr-only">{t('cowork_proposals.text_legend', 'Struck out goes, marked + comes.')}</span>
            {textLines(text).map((l, i) => (
                <div key={`${i}-${l.mark}`} className={`flex gap-1.5 whitespace-pre-wrap break-words ${LINE_CLASS[l.mark]}`} data-mark={l.mark}>
                    <span aria-hidden="true" className="w-2 shrink-0 text-center">{LINE_SIGN[l.mark]}</span>
                    <span className="min-w-0">{l.mark === 'gone' ? <del>{l.line}</del> : l.mark === 'new' ? <ins className="no-underline">{l.line}</ins> : l.line}</span>
                </div>
            ))}
        </div>
    );
}

/** Every step as it will be once approved, in the order they run; the new and changed ones say so. */
function StepsOnceApproved({ proposal, t }: { proposal: CoworkProposal; t: TranslateFn }) {
    if (!proposal.steps?.length) return null;
    const changeOf = new Map(proposal.changes.map((c) => [c.id, c.change]));
    return (
        <div className="flex flex-col gap-1" data-testid="cowork-proposal-steps">
            <span className={LABEL}>{t('cowork_proposals.steps_heading', 'The steps once you approve')}</span>
            <ol className="m-0 flex list-decimal flex-col gap-0.5 pl-5 text-[12.5px] text-[var(--text-primary)]">
                {proposal.steps.map((step) => {
                    const change = changeOf.get(step.id);
                    return (
                        <li key={step.id}>
                            {step.title}
                            {change && change !== 'removed' && <span className="ml-1.5 text-[11px] font-medium text-[var(--text-tertiary)]">· {t(`cowork_proposals.change.${change}`, CHANGE_FALLBACK[change])}</span>}
                        </li>
                    );
                })}
            </ol>
        </div>
    );
}

export default function CoworkProposalDetails({ proposal, t, compact = false }: { proposal: CoworkProposal; t: TranslateFn; compact?: boolean }) {
    return (
        <div className="flex flex-col gap-2.5" data-testid="cowork-proposal-details">
            <StepsOnceApproved proposal={proposal} t={t} />
            {proposal.changes.length > 0 && (
                <div className="flex flex-col gap-1">
                    <span className={LABEL}>{t('cowork_proposals.changes_heading', 'What changes')}</span>
                    <ul className="flex flex-col gap-0.5">
                        {proposal.changes.map((c) => (
                            <li key={c.id} className="text-[12px] text-[var(--text-secondary)]" data-testid={`cowork-proposal-change-${c.id}`}>
                                <span className="font-medium text-[var(--text-primary)]">{t(`cowork_proposals.change.${c.change}`, CHANGE_FALLBACK[c.change])}</span> · {c.title}
                                {c.text?.map((text, i) => <TextChange key={i} text={text} t={t} />)}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <div className="flex flex-col gap-1">
                <span className={LABEL}>{t('cowork_proposals.widens.heading', 'What it may newly do')}</span>
                {proposal.widens.length === 0
                    ? <span className="text-[12px] text-[var(--text-secondary)]">{t('cowork_proposals.widens.none', 'Nothing it could not do before.')}</span>
                    : (
                        <ul className="flex flex-col gap-0.5" data-testid="cowork-proposal-widens">
                            {proposal.widens.map((w) => <li key={w} className="text-[12px] text-[var(--warning-ink)]">{w}</li>)}
                        </ul>
                    )}
            </div>
            {(!compact || proposal.replay) && <div className="flex flex-col gap-1">
                <span className={LABEL}>{t('cowork_proposals.replay.heading', 'On the past runs')}</span>
                <span className="text-[12px] text-[var(--text-secondary)]" data-testid="cowork-proposal-replay">{replayLine(proposal.replay, t, proposal.reasonCode === 'owner_request')}</span>
            </div>}
        </div>
    );
}
