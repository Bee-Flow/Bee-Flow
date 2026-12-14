/**
 * The conversation with Bee on the Cowork home (./CoworkBeeInput.tsx shows it): a sentence goes to what it is about by
 * itself where that is plain (a shortcut, an assignment's name), else Bee reads it (POST /api/cowork/home/intent) and
 * the answer decides: new work, an open draft, an assignment, a list or a page.
 *
 * Nothing that was typed gets lost: what is refused, failed or was stopped goes back to the box or stays in sight with
 * Try again. And nobody is taken away from a page they went to meanwhile: an answer that opens something is held until
 * they are back and say so.
 */
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from 'react';
import type { SharedItem } from '@/api/coworkShares';
import type { CoworkItem } from '@/api/cowork.types';
import { useCoworkHomeRequest, type HomeReply } from '@/api/coworkHomeIntent';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useTranslation } from '@/hooks/useTranslation';
import type CoworkOrb from './CoworkOrb';
import { COWORK_SHEET_PANELS, type ComposerSeed, type CoworkSheetPanel, type HomeTransfer } from './coworkSheetPanels';
import { homeShortcut } from './coworkHomeShortcuts';
import type { TaskMessageInput } from './task/TaskMessageInput';
import { teamworkRequest } from './coworkTeamworkRequest';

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
export interface BeeInputProps {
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
    /** The sentence that could not be worked out, with a way to try it again, and to let it go. */
    failure?: { sentence: string; retry: () => void; drop: () => void; yourself?: () => void } | null;
    /** The sentence that is open outside the box: being worked out, or waiting for its readback. */
    openSentence?: string;
    /** Bee shows something above the box (a set-up, a question): the box needs no example. */
    engaged?: boolean;
    /** Escape: leave the readback or the reading, with the sentence back in the box. */
    onEscape?: () => void;
    /** Keep what is typed or open for this tab (./coworkHomeDraft.ts). */
    keep?: boolean;
    atLimit: boolean;
    /** The most assignments a member can have, for the line that says so before anything is typed. */
    maxItems?: number;
    tier: string;
    destinations?: HomeDestinations;
}

export type Candidate = CoworkItem & {sharedBy?: string};
export type Choices = {tasks: Candidate[]; question?: string};
export type Answer = Partial<Omit<HomeReply, 'action'>> & {action: HomeReply['action'] | 'greeting'};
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

// A question already pointing to one assignment can warm its page before Enter. No text leaves the box.
function useNamedPage(items: Candidate[], text: string) {
    const target = namedQuestion(items, text.trim());
    const page = target && (target.sharedBy === undefined ? 'task' : 'shared');
    useEffect(() => { if (page) void COWORK_SHEET_PANELS[page].component.preload(); }, [page]);
}

/** Start on new work; at the limit it says so and gives the sentence back. */
function startHomeTask(sentence: string, {go, atLimit, destinations, items}: Pick<BeeInputProps, 'go' | 'atLimit' | 'destinations' | 'items'>, refuse: (why: string) => void, t: ReturnType<typeof useTranslation>['t']) {
    if (atLimit) return refuse(t('cowork_home.at_limit', 'You have {count} assignments, the most you can have. Delete one to add another.', {count: items.length}));
    if (destinations?.embedded) destinations.returnHome?.();
    go(sentence);
}

function accessibleCandidates(owned: CoworkItem[], shared: SharedItem[] = []): Candidate[] {
    return [...owned, ...shared.map(task => ({...task, prompt: '', runCount: 0, sharedBy: task.ownerName}))];
}

function visitTask(task: Candidate, question: string | undefined, {ask, open, destinations}: Pick<BeeInputProps, 'ask' | 'open' | 'destinations'>) {
    if (question) ask?.(task.id, question, task.sharedBy !== undefined);
    else if (task.sharedBy !== undefined) destinations?.panel({kind: 'shared', id: task.id});
    else open?.(task.id);
}

/** Why a reading was cut off: the member pressed Stop, what it was about changed, or the page is left. */
type Cut = 'stopped' | 'changed' | 'left';

interface InterpreterProps {
    candidates: Candidate[];
    tier: string;
    context?: string;
    pendingDraft?: string;
    apply: (reply: Answer, message: string) => void;
    setNotice: (text: string) => void;
    /** Put the sentence back in the box. */
    giveBack: (sentence: string) => void;
    t: ReturnType<typeof useTranslation>['t'];
}

function useHomeInterpreter({candidates, tier, context, pendingDraft, apply, setNotice, giveBack, t}: InterpreterProps) {
    const requestIntent = useCoworkHomeRequest();
    const [failed, setFailed] = useState('');
    // The sentence being read, shown as "You asked: …" until Bee answers (and after a failure, as `failed`).
    const [asked, setAsked] = useState('');
    const request = useRef<AbortController | null>(null);
    const previous = useRef('');
    const cut = (why: Cut) => request.current?.abort(why);
    useLayoutEffect(() => () => cut('changed'), [pendingDraft, context]);
    useEffect(() => () => cut('left'), []);
    function cutOff(message: string, why: unknown) {
        setNotice('');
        if (why !== 'left') giveBack(message);
    }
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
            if (control.signal.aborted) return cutOff(message, control.signal.reason);
            const followup = !!previous.current;
            previous.current = reply.action === 'answer' ? [previous.current, message, reply.answer].filter(Boolean).join('\n').slice(-3500) : '';
            apply(followup ? reply : {...reply, brief: undefined}, message);
        } catch (err) {
            if (control.signal.aborted) return cutOff(message, control.signal.reason);
            setNotice(err instanceof Error ? err.message : t('cowork_panels.failed_try', 'That did not work. Try again.'));
            setFailed(message);
        } finally {
            if (request.current === control) request.current = null;
            setAsked('');
        }
    }
    const forget = () => { previous.current = ''; setFailed(''); };
    return {interpret, forget, busy: requestIntent.isPending, failed, asked, clearFailed: () => setFailed(''), stop: () => cut('stopped')};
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

/** Answers that open another page. */
const OPENS_PAGE: ReadonlySet<Answer['action']> = new Set<Answer['action']>(['open', 'task', 'teamwork', 'preferences', 'templates', 'org']);

/** The home is behind another page the member opened meanwhile. */
const isHidden = (input: RefObject<HTMLElement | null>): boolean => !!input.current?.closest('[hidden]');

/** An answer that would open a page while the member is on another one: kept, until they say to go on. */
function useHeldAnswer(inputRef: BeeInputProps['inputRef']) {
    const [held, setHeld] = useState<{reply: Answer; message: string} | null>(null);
    const hold = (reply: Answer, message: string): boolean => {
        const holds = OPENS_PAGE.has(reply.action) && isHidden(inputRef);
        setHeld(holds ? {reply, message} : null);
        return holds;
    };
    return {held, hold, drop: () => setHeld(null)};
}

type Read = ReturnType<typeof useTranslation>['t'];

interface AnswerProps extends Pick<BeeInputProps, 'go' | 'items' | 'ask' | 'open' | 'atLimit' | 'destinations' | 'onRefine' | 'inputRef'> {
    candidates: Candidate[];
    offer: (reply: Answer, message: string) => void;
    giveBack: (sentence: string) => void;
    t: Read;
}

const helpLine = (t: Read) => t('cowork_home.dialog.help', 'Describe a new assignment, ask to see your assignments, or mention an assignment by name.');

/** What an answer leads to: new work, an open draft, an assignment, a list, a page, or words. */
function useBeeAnswers({go, items, ask, open, atLimit, destinations, onRefine, inputRef, candidates, offer, giveBack, t}: AnswerProps) {
    const [choices, setChoices] = useState<Choices | null>(null);
    const [notice, setNotice] = useState('');
    const [surface, setSurface] = useState<'shared' | 'attention' | null>(null);
    const { held, hold, drop } = useHeldAnswer(inputRef);
    const visit = (task: Candidate, question?: string) => visitTask(task, question, {ask, open, destinations});
    const refuse = (why: string, sentence: string) => { setNotice(why); giveBack(sentence); };
    function createOrRefine(reply: Answer, message: string) {
        if (onRefine && reply.action === 'refine') return onRefine(message);
        if (onRefine) return refuse(t('cowork_home_flow.finish_first', 'Finish this assignment first, or change your request. Your new sentence is back in the box.'), message);
        if (reply.action === 'refine') return refuse(helpLine(t), message);
        return startHomeTask(reply.brief || message, {go, atLimit, destinations, items}, why => refuse(why, message), t);
    }
    function proposeTask(reply: Answer, message: string) {
        const indices = reply.indices ?? [];
        const matches = indices.length ? candidates.filter((_, index) => indices.includes(index)) : items;
        if (matches.length === 1) return visit(matches[0], reply.action === 'open' ? undefined : message);
        if (matches.length) setNotice(t('cowork_home.existing.choose', 'Choose an assignment'));
        setChoices({tasks: matches, question: reply.action === 'open' ? undefined : message});
    }
    function openPage(action: Parameters<typeof homePanel>[0], message: string, section?: string) {
        if (!destinations) return;
        if (action === 'org' && !destinations.admin) return setNotice(t('cowork_panels.org.not_admin', 'Only administrators of your organisation can see and change these rules.'));
        destinations.panel(homePanel(action, message, section));
    }
    function perform(reply: Answer, message: string) {
        const {action, section} = reply;
        switch (action) {
            case 'create': case 'refine': return createOrRefine(reply, message);
            case 'task': case 'open': return proposeTask(reply, message);
            case 'tasks': return setChoices({tasks: items});
            case 'shared': case 'attention': return setSurface(action);
            case 'greeting': return setNotice(t('cowork_home.dialog.greeting', 'Hi! How can I help?'));
            case 'answer': return setNotice(reply.answer || helpLine(t));
            default: return openPage(action, message, section);
        }
    }
    const forgetShown = () => { setChoices(null); setSurface(null); setNotice(''); };
    function apply(reply: Answer, message: string) {
        forgetShown();
        offer(reply, message);
        if (!hold(reply, message)) perform(reply, message);
    }
    const goOn = () => { if (held) { drop(); perform(held.reply, held.message); } };
    return { choices, surface, notice, setNotice, held, drop, goOn, visit, apply, forgetShown, pick: (task: Candidate) => visit(task, choices?.question) };
}

export function useBeeHome(props: BeeInputProps) {
    const {text, edit, items, ask, destinations, tier, pendingDraft, taskId, preparing, inputRef} = props;
    const { t } = useTranslation();
    const { queued, queue } = useHomeTurnQueue(preparing, submit);
    const { responses, original, offer, clear } = useHomeResponses(pendingDraft);
    const candidates = accessibleCandidates(items, destinations?.sharedItems);
    useNamedPage(candidates, text);
    const giveBack = (sentence: string) => { edit(current => current.trim() ? current : sentence); inputRef.current?.focus(); };
    const answers = useBeeAnswers({ ...props, candidates, offer, giveBack, t });
    const { apply, pick, visit, notice, setNotice } = answers;
    const { interpret, busy, failed, forget, asked, stop, clearFailed } = useHomeInterpreter({ candidates, tier, context: destinations?.context, pendingDraft, apply, setNotice, giveBack, t });
    // What Bee said about a draft goes with it.
    useAdjustOnChange([!!pendingDraft], () => setNotice(''));
    /** A sentence that says by itself where it goes. */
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
        if (target) visit(target, message);
        return !!target;
    }
    async function read(message: string) {
        if (direct(message)) return;
        answers.forgetShown();
        answers.drop();
        clear();
        await interpret(message);
    }
    async function submit(override?: string) {
        const message = (override ?? text).trim();
        if (!message || busy) return;
        if (override === undefined) edit('');
        clearFailed();
        if (preparing) {
            queue(message);
            return;
        }
        if (taskId && ask) { ask(taskId, message); return; }
        await read(message);
    }
    /** A request another page passed to the home: never about the assignment on screen, and never in the box's way. */
    function receive(action: HomeTransfer, sentence: string) {
        if (action === 'ask') void read(sentence);
        else apply({action}, sentence);
    }
    function chooseResponse(value: string) {
        if (busy || !responses.includes(value)) return;
        if (!original) return void submit(value);
        forget();
        apply({action: 'create'}, original + '\n' + value);
    }
    const { choices, surface, held, goOn } = answers;
    return {receive, submit, choices, pick, notice, surface, busy, responses, chooseResponse, queued, failed, asked, stop, held, goOn,
        dropFailed: () => { clearFailed(); setNotice(''); }};
}
