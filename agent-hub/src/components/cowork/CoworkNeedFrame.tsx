/**
 * The frame every card of ./CoworkNeedCard.tsx shares, and the one way a card acts.
 *
 *   On the home      a row of the "Needs you" list: the task it is about first (a link that opens it), then ONE plain
 *                    sentence, a line under it, what it is about (a message, a fix), and the buttons: one primary
 *                    action that resolves it and a secondary way out.
 *   Inside a task    (`solo`) the same without the task's name, as a flat card of its own with a coloured edge:
 *                    amber for a question, red for a problem.
 *
 * A card fades in when it arrives. One that puts itself aside (`open` false) fades out before it is gone; one whose
 * need is answered goes with the list it was in.
 *
 * An action runs through `useNeedAct`: the buttons wait while it runs, a refusal is said in the server's own words
 * under them, and afterwards every Cowork read is read again, so the card goes once its need is gone.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { useOnce } from './task/useOnce';
import { ENTER, LEAVE, TINT, useLeave } from './coworkMotion';
import { BLOCKS, type NeedCardData } from './coworkNeedsModel';
import { ALERT, CARD_INSET, META } from './coworkUi';
import { FOCUS_RING } from '../shared/buttonClasses';
import { useTranslation } from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';

/** Where a card can take the owner in the assignment: its steps, what is to be decided, its last result, or a setting. */
export type TaskFocus = 'steps' | 'review' | 'result' | 'uses' | 'when';
export const NeedsOverview = createContext(false);

/** What every card of a kind receives. */
export interface NeedKindProps {
    need: NeedCardData;
    solo: boolean;
    /** Within an assignment use the same permission review and live state as its header. */
    onRun?: () => void;
    onOpenTask: (itemId: string, focus?: TaskFocus) => void;
    /** After the card's action worked: one sentence that says what happened (the page shows it a moment). */
    onDone: (message: string) => void;
    /**
     * The card is in the middle of something (a second question after its action): its page keeps it until `null`, also
     * when what it was about is answered and no longer waits.
     */
    onHold?: (need: NeedCardData | null) => void;
}

interface NeedFrameProps {
    need: NeedCardData;
    solo: boolean;
    onOpenTask: (itemId: string, focus?: TaskFocus) => void;
    title: string;
    sub?: string | null;
    /** What it is about, between the sentence and the buttons. */
    extra?: ReactNode;
    actions: ReactNode;
    error?: Error | null;
    /** False once the card put itself aside ("Not now"): it fades out, then it is gone. */
    open?: boolean;
}

const SOLO_TONE: Readonly<Record<'failed' | 'needs', string>> = {
    failed: 'rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--error)_45%,var(--border-default))] bg-[var(--bg-card)]',
    needs: 'rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--warning)_55%,var(--border-default))] bg-[var(--bg-card)]',
};

const DOT: Readonly<Record<'failed' | 'needs', string>> = {
    failed: 'bg-[var(--error-ink)]',
    needs: 'bg-[var(--warning-ink)]',
};

export function NeedFrame({ need, solo, onOpenTask, title, sub, extra, actions, error, open = true }: NeedFrameProps) {
    const { t } = useTranslation();
    const tone = BLOCKS[need.kind];
    const { ref, mounted, leaving } = useLeave<HTMLElement>(open);
    const overview = useContext(NeedsOverview);
    if (!mounted) return null;
    if (overview) return <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--bg-secondary)]"
        data-testid="cowork-need-card" data-kind={need.kind} onClick={() => onOpenTask(need.itemId, 'review')}>
        <span className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
            <strong className="text-[length:var(--ui-text-md)] font-semibold">{need.title || t('cowork_home.untitled', 'Untitled assignment')}</strong>
            <span className={META}>{title}</span>
        </span>
        <ChevronRight className="shrink-0 text-[var(--ui-text-muted)]" size={16} aria-hidden="true" />
    </button>;
    return (
        <article ref={ref} className={`flex flex-col gap-3 p-4 ${leaving ? LEAVE : ENTER} ${solo ? SOLO_TONE[tone] : ''}`} data-testid="cowork-need-card" data-kind={need.kind}>
            <div className="flex flex-col gap-0.5 min-w-0">
                {!solo && (
                    <button
                        type="button"
                        className={`self-start inline-flex items-center gap-1.5 -my-1.5 min-h-9 pointer-coarse:-my-2.5 pointer-coarse:min-h-11! rounded-lg text-[13px] leading-5 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline ${TINT} ${FOCUS_RING}`}
                        onClick={() => onOpenTask(need.itemId)}
                    >
                        <span aria-hidden="true" className={`w-2 h-2 rounded-full flex-shrink-0 ${DOT[tone]}`} />
                        {need.title || t('cowork_home.untitled', 'Untitled assignment')}
                    </button>
                )}
                <p className="m-0 text-[14px] leading-5 font-semibold text-[var(--text-primary)]">{title}</p>
                {sub && <p className={`m-0 ${META}`}>{sub}</p>}
            </div>
            {extra}
            <div className="flex flex-wrap items-center gap-2">{actions}</div>
            {error && <p role="alert" className={ALERT}>{errorMessage(error) || t('cowork_home.failed', 'That did not work. Try again.')}</p>}
        </article>
    );
}

/** A box for what the card is about: the message that waits, the agent's question. */
export function NeedBox({ children, testId }: { children: ReactNode; testId?: string }) {
    return (
        <div className={`${CARD_INSET} px-3 py-3 text-[14px] leading-5 whitespace-pre-wrap break-words text-[var(--text-secondary)]`} data-testid={testId}>
            {children}
        </div>
    );
}

interface NeedAct { run: () => Promise<unknown>; done?: string; settle?: boolean }

/**
 * The card's action: run it, then read every Cowork query again and say what happened. A second press while it runs
 * does nothing. `settle: false` leaves the reads alone, for a card that has a second question after its action (a
 * message sent: "always allow?"). An action that answers a sentence says that one instead of `done`.
 */
export function useNeedAct(onDone: (message: string) => void) {
    const client = useQueryClient();
    const act = useMutation<unknown, Error, NeedAct>({
        mutationFn: ({ run }) => run(),
        onSuccess: async (answer, { done, settle = true }) => {
            if (settle) await client.invalidateQueries({ queryKey: ['cowork'] });
            const said = typeof answer === 'string' && answer ? answer : done;
            if (said) onDone(said);
        },
    });
    const { mutateAsync } = act;
    const once = useOnce();
    const mutate = useCallback((what: NeedAct) => once(() => mutateAsync(what)), [once, mutateAsync]);
    return { ...act, mutate };
}
