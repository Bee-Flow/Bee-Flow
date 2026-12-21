import { useMemo } from 'react';
import { TriangleAlert } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { checkOutcome } from '@/hooks/appBuilderStream/checkOutcome';
import { receiptOf } from '@/hooks/appBuilderStream/receipt';
import { useOptionalAppEditor } from '../state/AppEditorContext';
import { activitySummary, callsOf, provisionalIssue } from './activitySummary';
import type { ResultNote } from './activitySummary';
import CheckOutcomeLine from './CheckOutcomeLine';
import ReceiptLine from './ReceiptLine';
import WhatChanged from './WhatChanged';
import type { ChangeActions } from './WhatChanged';

type Result = ReturnType<typeof activitySummary>;

interface ActivityProps {
    toolCalls: unknown;
    running?: boolean;
    busy?: boolean;
    hasAnswer?: boolean;
    /** A separate question, plan, team or failure already explains the reply. */
    explained?: boolean;
    actions?: ChangeActions;
    testOutcome?: unknown;
    receipt?: unknown;
    followingError?: string;
    answer?: string;
}

/** Never bury an unresolved refusal, including a failed preview on a reloaded proposal. */
function Issues({ result, followingError, answer }: Pick<CompleteProps, 'result' | 'followingError' | 'answer'>) {
    const { t } = useTranslation();
    const issues = result.issues.filter(line => line !== followingError && !(result.discarded && answer?.includes(line)));
    if (!issues.length) return null;
    return (
        <div role="alert" className="flex w-full items-start gap-2 text-[13px] leading-5 text-[var(--text-primary)]">
            <TriangleAlert size={15} aria-hidden className="mt-0.5 shrink-0 text-[var(--ui-warning)]" />
            <div className="min-w-0 space-y-1">
                {result.discarded && <strong>{t('studio_visual.draft_unchanged', 'Design changes not saved')}</strong>}
                {issues.map(line => <p key={line}>{line}</p>)}
            </div>
        </div>
    );
}

function DataResults({ notes }: { notes: ResultNote[] }) {
    return (
        <ul className="text-xs leading-5 text-[var(--text-secondary)]">
            {notes.map(({ title, detail }) => (
                <li key={title + '\n' + detail} className="flex flex-wrap gap-x-1.5 px-1.5 py-1">
                    <span>{title}</span>
                    {detail && <span className="font-medium text-[var(--text-primary)]">{detail}</span>}
                </li>
            ))}
        </ul>
    );
}

interface CompleteProps extends ActivityProps {
    result: Result;
}

function ResultDetails({ actions, result, usage, testOutcome }: Pick<CompleteProps, 'actions' | 'result' | 'testOutcome'> & { usage: ReturnType<typeof receiptOf> }) {
    const { t } = useTranslation();
    const hasData = !!result.notes.length;
    return (
        <WhatChanged actions={actions} title={actions || hasData
            ? t('studio_apps_edit.chat.what_changed', 'What changed')
            : t('studio_conversation.details', 'Details')}>
            {hasData && <DataResults notes={result.notes} />}
            {!!testOutcome && <CheckOutcomeLine value={testOutcome} disabled />}
            {result.corrected && <p className="px-1.5 py-1 text-xs text-[var(--text-secondary)]">{t('studio_visual.corrected', 'Corrected before saving')}</p>}
            {hasData && actions?.onUndo && <p className="px-1.5 py-1 text-xs leading-5 text-[var(--text-secondary)]">
                {t('studio_conversation.undo_data', 'Undo restores the app layout and settings. Changes to stored data stay in place.')}
            </p>}
            {usage && <ReceiptLine receipt={usage} />}
        </WhatChanged>
    );
}

function alreadyExplained({ result, hasAnswer, explained }: CompleteProps) {
    return !!(explained || result.discarded || hasAnswer);
}

function Completed(props: CompleteProps) {
    const { result, busy, actions, testOutcome, receipt } = props;
    const { t } = useTranslation();
    const check = checkOutcome(testOutcome);
    const hasData = !!result.notes.length;
    const usage = receiptOf(receipt);
    const covered = alreadyExplained(props);
    const showChecksInDetails = check?.proposal === 'discarded' && covered;
    const showDetails = [actions, hasData, usage, result.corrected, showChecksInDetails].some(Boolean);
    const fallback = !covered && !check && !result.issues.length && !actions;
    return (
        <>
            {fallback && !hasData && (
                <p className="w-full text-sm leading-5">
                    {result.names.join(', ') || t('studio_conversation.no_summary', 'There’s no summary for this request. Ask the assistant to explain what happened.')}
                </p>
            )}
            {check && !showChecksInDetails && <CheckOutcomeLine value={check} disabled={!!busy} />}
            {showDetails && <ResultDetails actions={actions} result={result} usage={usage} testOutcome={showChecksInDetails ? check : undefined} />}
        </>
    );
}

/** One quiet result, independent of how many intermediate calls produced it.
 * Only actual draft changes offer an undo. A data receipt never implies that
 * an external write or a newly created table will be undone with the layout. */
export default function AppBuilderActivity(props: ActivityProps) {
    const { toolCalls, running, followingError } = props;
    const { t } = useTranslation();
    const definition = useOptionalAppEditor()?.definition;
    const hasRejection = checkOutcome(props.testOutcome)?.proposal === 'discarded' && !!(followingError || props.answer);
    const result = useMemo(() => {
        const calls = callsOf(toolCalls);
        return activitySummary(hasRejection ? calls.filter(call => !provisionalIssue(call)) : calls, definition, t, running);
    }, [toolCalls, definition, t, running, hasRejection]);
    return (
        <div data-testid="builder-activity" className="flex min-w-0 flex-wrap items-center gap-x-4 text-[var(--text-primary)] empty:hidden">
            <Issues result={result} followingError={followingError} answer={props.answer} />
            {!running && <Completed {...props} result={result} />}
        </div>
    );
}
