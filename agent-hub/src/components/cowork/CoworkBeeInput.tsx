import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { TaskMessageInput } from './task/TaskMessageInput';
import type { SharedItem } from '@/api/coworkShares';
import type { CoworkItem } from '@/api/cowork.types';
import { useCoworkHomeRequest, type HomeReply } from '@/api/coworkHomeIntent';
import { useTranslation } from '@/hooks/useTranslation';
import CoworkOrb, { HasTaskOrb } from './CoworkOrb';
import type { ComposerSeed, HomeTransfer } from './coworkSheetPanels';
import { whenLine } from './coworkOverviewModel';
import { ALERT, LINK_INLINE, META } from './coworkUi';
import { homeShortcut } from './coworkHomeShortcuts';
import { teamworkRequest } from './coworkTeamworkRequest';
import type { CoworkSheetPanel } from './coworkSheetPanels';
import { choiceDetail } from './CoworkExistingTasks';

export interface HomeDestinations {
    panel: (panel: CoworkSheetPanel) => void;
    admin: boolean;
    embedded: boolean;
    context?: string;
    returnHome?: () => void;
    attention: ReactNode;
    emptyTasks?: ReactNode;
    shared: ReactNode;
    sharedItems: SharedItem[];
}
interface Props {
    seed?: ComposerSeed | null;
    children?: ReactNode;
    orb?: ComponentProps<typeof CoworkOrb>;
    advanced?: boolean;
    taskId?: string;
    pendingDraft?: string;
    onRefine?: (message: string) => void;
    preparing?: boolean;
    text: string;
    edit: ComponentProps<typeof TaskMessageInput>['setText'];
    go: (sentence?: string) => void;
    inputRef: RefObject<HTMLTextAreaElement | null>;
    items: CoworkItem[];
    ask?: (id: string, text: string, shared?: boolean) => void;
    open?: (id: string) => void;
    error?: string | null;
    atLimit: boolean;
    /** The most assignments a member can have, for the line that says so before anything is typed. */
    maxItems?: number;
    tier: string;
    destinations?: HomeDestinations;
}

type Candidate = CoworkItem & {sharedBy?: string};
type Choices = {tasks: Candidate[]; question?: string};
type Answer = Partial<Omit<HomeReply, 'action'>> & {action: HomeReply['action'] | 'greeting'};
type Responses = { options: string[]; brief?: string; draft?: string };

function homePanel(action: 'org' | 'preferences' | 'teamwork' | 'templates', message: string, section?: string): CoworkSheetPanel {
    if (action === 'teamwork') return teamworkRequest(message, undefined, true) ?? {kind: 'teamwork'};
    return {kind: action === 'preferences' ? 'settings' : action, section};
}

function singleByTitle(items: Candidate[], message: string) {
    const matches = items.filter(item => item.title.toLowerCase() === message.toLowerCase());
    return matches.length === 1 ? matches[0] : undefined;
}

function namedQuestion(items: Candidate[], message: string) {
    if (!/^(?:why|waarom|share|deel|pause|pauzeer|resume|hervat|delete|verwijder|rename|hernoem)\b/i.test(message)) return;
    const titles = items.filter(item => item.title && message.toLowerCase().includes(item.title.toLowerCase()));
    return titles.length === 1 ? titles[0] : undefined;
}

function startHomeTask(sentence: string, {go, atLimit, destinations, items}: Pick<Props, 'go' | 'atLimit' | 'destinations' | 'items'>, notice: (value: string) => void, t: ReturnType<typeof useTranslation>['t']) {
    if (atLimit) return notice(t('cowork_home.at_limit', 'You have {count} assignments, the most you can have. Delete one to add another.', {count: items.length}));
    if (destinations?.embedded) destinations.returnHome?.();
    go(sentence);
}

function accessibleCandidates(owned: CoworkItem[], shared: SharedItem[] = []): Candidate[] {
    return [...owned, ...shared.map(task => ({...task, prompt: '', runCount: 0, sharedBy: task.ownerName}))];
}

function visitTask(task: Candidate, question: string | undefined, {ask, open, destinations}: Pick<Props, 'ask' | 'open' | 'destinations'>) {
    if (question) ask?.(task.id, question, task.sharedBy !== undefined);
    else if (task.sharedBy !== undefined) destinations?.panel({kind: 'shared', id: task.id});
    else open?.(task.id);
}

interface InterpreterProps {
    candidates: Candidate[];
    tier: string;
    context?: string;
    pendingDraft?: string;
    apply: (reply: Answer, message: string) => void;
    setNotice: (text: string) => void;
    t: ReturnType<typeof useTranslation>['t'];
}

function useHomeInterpreter({candidates, tier, context, pendingDraft, apply, setNotice, t}: InterpreterProps) {
    const requestIntent = useCoworkHomeRequest();
    const [failed, setFailed] = useState('');
    // The sentence being read, shown as "You asked: …" until Bee answers (and after a failure, as `failed`).
    const [asked, setAsked] = useState('');
    const request = useRef<AbortController | null>(null);
    const previous = useRef('');
    useLayoutEffect(() => () => request.current?.abort(), [pendingDraft, context]);
    async function interpret(message: string) {
        if (request.current) return;
        setFailed('');
        setAsked(message);
        const control = new AbortController();
        request.current = control;
        try {
            const titles = candidates.map(task => task.sharedBy === undefined ? task.title : task.title + ' (shared by ' + task.sharedBy + ')');
            const reply = await requestIntent.mutateAsync({
                question: {message, titles, tier, previous: [previous.current, context, pendingDraft].filter(Boolean).join('\n')},
                signal: control.signal, partial: setNotice,
            });
            if (control.signal.aborted) return;
            const followup = !!previous.current;
            previous.current = reply.action === 'answer' ? [previous.current, message, reply.answer].filter(Boolean).join('\n').slice(-3500) : '';
            apply(followup ? reply : {...reply, brief: undefined}, message);
        } catch (err) {
            if (!control.signal.aborted) {
                setNotice(err instanceof Error ? err.message : t('cowork_panels.failed_try', 'That did not work. Try again.'));
                setFailed(message);
            }
        } finally {
            request.current = null;
            setAsked('');
        }
    }
    const forget = () => { previous.current = ''; setFailed(''); };
    return {interpret, forget, busy: requestIntent.isPending, failed, asked};
}

function useHomeTurnQueue(preparing: boolean | undefined, submit: (message: string) => Promise<void>) {
    const [queued, setQueued] = useState('');
    const resume = useEffectEvent(async (message: string) => {
        await submit(message);
        setQueued('');
    });
    useEffect(() => {
        if (!queued || preparing) return;
        void resume(queued);
    }, [queued, preparing]);
    return {queued, queue: setQueued};
}

function useHomeResponses(pendingDraft?: string) {
    const [turn, setTurn] = useState<Responses | null>(null);
    const active = turn?.draft === pendingDraft ? turn : null;
    const offer = (reply: Answer, message: string) => setTurn(reply.responses?.length ? {
        options: reply.responses, brief: reply.clarifiesTask && !pendingDraft ? message : undefined, draft: pendingDraft,
    } : null);
    return { responses: active?.options ?? [], original: active?.brief, offer, clear: () => setTurn(null) };
}

function useBeeHome({text, edit, go, items, ask, open, atLimit, destinations, tier, pendingDraft, onRefine, taskId, preparing}: Props) {
    const { t } = useTranslation();
    const [choices, setChoices] = useState<Choices | null>(null);
    const [notice, setNotice] = useState('');
    const [surface, setSurface] = useState<'shared' | 'attention' | null>(null);
    const { queued, queue } = useHomeTurnQueue(preparing, submit);
    const { responses, original, offer, clear } = useHomeResponses(pendingDraft);
    const candidates = accessibleCandidates(items, destinations?.sharedItems);
    const { interpret, busy, failed, forget, asked } = useHomeInterpreter({ candidates, tier, context: destinations?.context, pendingDraft, apply, setNotice, t });
    const visit = (task: Candidate, question?: string) => visitTask(task, question, {ask, open, destinations});
    const pick = (task: Candidate) => visit(task, choices?.question);
    function createOrRefine(reply: Answer, message: string) {
        if (onRefine && reply.action === 'refine') return onRefine(message);
        if (onRefine) return setNotice(t('cowork_home.dialog.other_draft', 'Finish or cancel this draft before starting another assignment.'));
        if (reply.action === 'refine') return setNotice(t('cowork_home.dialog.help', 'Describe a new assignment, ask to see your assignments, or mention an assignment by name.'));
        return startHomeTask(reply.brief || message, {go, atLimit, destinations, items}, setNotice, t);
    }
    function proposeTask(reply: Answer, message: string) {
        const indices = reply.indices ?? [];
        const matches = indices.length ? candidates.filter((_, index) => indices.includes(index)) : items;
        if (matches.length === 1) return visit(matches[0], reply.action === 'open' ? undefined : message);
        if (matches.length) setNotice(t('cowork_home.existing.choose', 'Choose an assignment'));
        setChoices({tasks: matches, question: reply.action === 'open' ? undefined : message});
    }
    function apply(reply: Answer, message: string) {
        const {action, section} = reply;
        setChoices(null);
        setSurface(null);
        offer(reply, message);
        setNotice('');
        if (action === 'create' || action === 'refine') return createOrRefine(reply, message);
        if (action === 'task' || action === 'open') return proposeTask(reply, message);
        if (action === 'tasks') return setChoices({tasks: items});
        if (action === 'shared' || action === 'attention') return setSurface(action);
        if (action === 'greeting') return setNotice(t('cowork_home.dialog.greeting', 'Hi! How can I help?'));
        if (action === 'answer') return setNotice(reply.answer || t('cowork_home.dialog.help', 'Describe a new assignment, ask to see your assignments, or mention an assignment by name.'));
        if (!destinations) return;
        if (action === 'org' && !destinations.admin) return setNotice(t('cowork_panels.org.not_admin', 'Only administrators of your organisation can see and change these rules.'));
        destinations.panel(homePanel(action, message, section));
    }
    function direct(message: string) {
        const shortcut = homeShortcut(message);
        if (shortcut === 'create' && pendingDraft) return false;
        if (shortcut) { forget(); apply({action: shortcut}, message); return true; }
        const exact = singleByTitle(candidates, message);
        if (exact) {
            pick(exact);
            return true;
        }
        const target = namedQuestion(candidates, message);
        if (target) {
            visit(target, message);
            return true;
        }
        return false;
    }
    async function submit(override?: string) {
        const message = (override ?? text).trim();
        if (!message || busy) return;
        if (override === undefined) edit('');
        if (preparing) {
            queue(message);
            return;
        }
        if (taskId && ask) { ask(taskId, message); return; }
        if (direct(message)) return;
        setChoices(null);
        setSurface(null);
        clear();
        setNotice('');
        await interpret(message);
    }
    function chooseResponse(value: string) {
        if (busy || !responses.includes(value)) return;
        if (!original) return void submit(value);
        forget();
        apply({action: 'create'}, original + '\n' + value);
    }
    return {apply, submit, choices, pick, notice, surface, busy, responses, chooseResponse, queued, failed, asked};
}

function TaskChoices({choices, pick, empty}: {choices: Choices; pick: (task: Candidate) => void; empty?: ReactNode}) {
    const {t} = useTranslation();
    if (!choices.tasks.length) return empty ?? <p role="status">{t('cowork_home.dialog.no_tasks', 'You have no assignments yet. What would you like me to do?')}</p>;
    return <div className="cowork-bee-options">
        {choices.tasks.map(task => <button type="button" key={task.id} className={LINK_INLINE} onClick={() => pick(task)}>
            {task.title}<small>{task.sharedBy ? t('cowork_home.shared.sees', 'From {owner} · you can see it', {owner: task.sharedBy}) : choiceDetail(task, choices.tasks, t) || whenLine(task, t)}</small>
        </button>)}
    </div>;
}

function useHomeTransfer({seed, destinations, inputRef, edit}: Props,
    apply: (reply: Answer, text: string) => void, submit: (text: string) => Promise<void>) {
    const routeIncoming = useEffectEvent((action: HomeTransfer, text: string) => {
        edit('');
        if (action === 'ask') void submit(text);
        else apply({action}, text);
    });
    useEffect(() => {
        if (inputRef.current?.closest('[hidden]')) return;
        const action = seed?.takeAction?.();
        if (seed && action) routeIncoming(action, seed.text);
    }, [seed, destinations?.context, inputRef]);
}

/** The sentence being read, or the one that failed, and that Bee is working on it while it is. */
function YouAsked({ asked, failed, busy }: { asked: string; failed: string; busy: boolean }) {
    const { t } = useTranslation();
    const shown = asked || failed;
    if (!shown) return null;
    return <>
        <p className={META} data-testid="cowork-you-asked">{t('cowork_clarity.you_asked', 'You asked: {sentence}', { sentence: shown })}</p>
        {busy && asked && <p role="status">{t('cowork_clarity.reading', 'Bee is reading your request…')}</p>}
    </>;
}

/** After a failure: the sentence again, or back in the box to change it. */
function AfterFailure({ failed, retry, edit }: { failed: string; retry: () => void; edit: () => void }) {
    const { t } = useTranslation();
    if (!failed) return null;
    return <div className="flex justify-center gap-3">
        <button type="button" className={LINK_INLINE} onClick={retry}>{t('cowork_task.retry', 'Try again')}</button>
        <button type="button" className={LINK_INLINE} onClick={edit}>{t('cowork_clarity.edit', 'Edit')}</button>
    </div>;
}

/** What Bee says beside the input: an error, a notice, or that the message waits for the running one. */
function BeeNotes({ error, notice, queued }: { error?: string | null; notice?: string | null; queued: boolean }) {
    const { t } = useTranslation();
    return <>
        {error && <p role="alert" className={ALERT}>{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {queued && <p role="status">{t('cowork_home.dialog.queued', 'I’ll take this up with your assignment in a moment.')}</p>}
    </>;
}

/** The short answers Bee offers as buttons. */
function AnswerOptions({ responses, busy, submit }: { responses: readonly string[]; busy: boolean; submit: (value: string) => void }) {
    if (responses.length === 0) return null;
    return <div className="cowork-answer-options">{responses.map(value =>
        <button type="button" key={value} disabled={busy} onClick={() => submit(value)}>{value}</button>)}</div>;
}

/** Said before typing at the assignment limit. */
function AtLimitLine({ count }: { count: number }) {
    const { t } = useTranslation();
    return <p className={META} data-testid="cowork-at-limit">
        {t('cowork_home.at_limit', 'You have {count} assignments, the most you can have. Delete one to add another.', { count })}
    </p>;
}

/**
 * Under an empty box on the home: why one starts here rather than in Chat, and one recurring example that fills the
 * box when chosen (the difference with Chat made concrete). Gone once something is typed or Bee is busy.
 */
function StartLine({ fill }: { fill: (example: string) => void }) {
    const { t } = useTranslation();
    const example = t('cowork_home.start_example', 'Every weekday at 09:00, list my meetings of the day and what I should prepare');
    return <div className="mt-2 flex flex-col items-center gap-1 text-center" data-testid="cowork-start-line">
        <p className="m-0 text-[13px] text-[var(--text-secondary)]">{t('cowork_home.start_line', 'Give Bee a task for now, for later or for set moments.')}</p>
        <button type="button" className="text-[13px] text-[var(--accent-primary)] underline-offset-2 hover:underline" onClick={() => fill(example)} data-testid="cowork-start-example">
            {t('cowork_home.start_try', 'Try: {example}', { example })}
        </button>
    </div>;
}

/** The start line shows on the home's own empty box, while Bee says and asks nothing. */
function showsStart(props: Props, bee: { busy: boolean; queued: unknown; responses?: readonly unknown[] | null; choices: unknown; surface: unknown }): boolean {
    const quiet = !bee.busy && !bee.queued && !bee.responses?.length && !bee.choices && !bee.surface;
    return quiet && !props.advanced && !props.taskId && !props.destinations?.embedded && !props.atLimit && !props.text.trim();
}

export default function CoworkBeeInput(props: Props) {
    const { t } = useTranslation();
    const {text, edit, inputRef, error, destinations} = props;
    const {apply, submit, choices, pick, notice, surface, busy, responses, chooseResponse, queued, failed, asked} = useBeeHome(props);
    useHomeTransfer(props, apply, submit);
    const inputIds = props.advanced ? {id: 'cowork-bee-message', testId: 'cowork-bee-message'} : {id: 'cowork-brief', testId: 'cowork-brief-input'};
    return <div className="cowork-bee-dialog">
        {!destinations?.embedded && <div className="cowork-welcome-orb"><CoworkOrb tone={busy ? 'thinking' : 'rest'} {...props.orb} /></div>}
        <HasTaskOrb.Provider value><div className="cowork-home-context">
            {props.children}
            {choices && <TaskChoices choices={choices} pick={pick} empty={destinations?.emptyTasks} />}
            {surface && destinations?.[surface]}
            <YouAsked asked={asked} failed={failed} busy={busy} />
            <BeeNotes error={error} notice={notice} queued={!!queued} />
            <AfterFailure failed={failed} retry={() => void submit(failed)} edit={() => { edit(failed); inputRef.current?.focus(); }} />
            <AnswerOptions responses={responses} busy={busy} submit={chooseResponse} />
        </div></HasTaskOrb.Provider>
        <div className="cowork-conversation" data-bee-pending={Boolean(queued)}>
            <TaskMessageInput text={text} setText={edit} inputRef={inputRef} send={() => { void submit(); }} busy={busy || !!queued}
                {...inputIds} maxLength={4000} />
        </div>
        {showsStart(props, { busy, queued, responses, choices, surface })
            && <StartLine fill={(example) => { edit(example); inputRef.current?.focus(); }} />}
        {/* Said before typing (the advanced home says it itself). The box stays open: it is also how an assignment is paused, changed or asked about. */}
        {props.atLimit && !props.advanced && !props.taskId && <AtLimitLine count={props.maxItems ?? props.items.length} />}
    </div>;
}
