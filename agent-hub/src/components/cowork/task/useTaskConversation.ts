import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useCoworkConversation, useCoworkProposals, useCoworkProposalActions, type CoworkGlobalDestination, type CoworkMessage, type CoworkPeopleDestination, type CoworkReply } from '@/api/coworkProposals';
import { refusalCode } from '@/api/coworkState';
import { ReplyInterrupted } from '@/api/readCoworkReply';
import { useCoworkItemActions } from '@/api/coworkTask';
import type { CoworkItem } from '@/api/cowork.types';
import type { PlanJob, PlanState } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';
import { isOperation, type OrbView } from './CoworkTaskOrb';
import { saysYes } from './saysYes';
import { keep, readKept } from './taskStore';
import useConversationClock from './useConversationClock';
import { useOnce } from './useOnce';
import useOrbDestinations from './useOrbDestinations';

interface Options {
    item: CoworkItem;
    /** Undefined while the steps are not read (yet): nothing of them is changed until they are. */
    plan?: PlanState;
    job: PlanJob | null;
    view: OrbView | 'settings'; live: boolean;
    /** What a change that is ready will be is on screen, with its Approve. */
    changeShown: boolean;
    openTask: (id: string, shared?: boolean) => void; select: (view: OrbView | CoworkGlobalDestination | CoworkPeopleDestination, message?: string, section?: string) => void; rebuild: () => void; t: TranslateFn;
}

/** How much of a conversation is kept for the visit. */
const KEPT_MESSAGES = 40;

/** A state that outlives the page for this visit (./taskStore.ts). */
function useKept<T>(id: string, part: string, empty: T, isEmpty: (value: T) => boolean) {
    const [value, setValue] = useState<T>(() => readKept<T>(id, part) ?? empty);
    const nothing = isEmpty(value);
    useEffect(() => keep(id, part, nothing ? null : value), [id, part, value, nothing]);
    return [value, setValue] as const;
}

/** A line of the conversation; `told` is what Bee is told of it later, when that is more than what is shown. */
type Line = CoworkMessage & { told?: string };

/**
 * Before the first approval a change is a new line in the instructions, and the steps are made again from them. The
 * steps it is about are named by their titles: an id means nothing to the next plan.
 */
function instructionOf(plan: PlanState | undefined, selected: readonly string[], instruction: string, t: TranslateFn): string {
    const steps = plan?.draft?.view.steps.filter(s => selected.includes(s.id)) ?? [];
    const about = steps.length ? t('cowork_task.edit.about_steps', 'About the steps: {steps}', { steps: steps.map(s => s.title).join(', ') }) : '';
    return [about, instruction].filter(Boolean).join('\n');
}

/** A removal before the first approval, as the line approved steps get in their instructions too: by title, never by id. */
function removalOf(plan: PlanState | undefined, stepIds: readonly string[], t: TranslateFn): string {
    const titles = plan?.draft?.view.steps.filter(s => stepIds.includes(s.id)).map(s => s.title) ?? [];
    return t('cowork_flow.brief.without_steps', 'Leave these steps out: {steps}', { steps: titles.join(', ') });
}

/** What Bee says while a change waits for Save: what pressing it does, and that it sends nothing. */
const pendingReply = (plan: PlanState | undefined, t: TranslateFn) => (plan?.draft
    ? t('cowork_task.edit.pending_test_yes', 'Got it. Press Save and test, or say “yes”: I make the steps again with this change and test them once. That takes a minute or two, and nothing is sent.')
    : t('cowork_task.edit.pending_save_yes', 'Got it. Press Save, or say “yes”, to keep this in the instructions.'));

/** A failure as a person reads it: the server's own sentence, or that Bee could not be reached. */
function failureLine(error: unknown, t: TranslateFn): string {
    if (error instanceof ReplyInterrupted) return t('cowork_task.talk.interrupted', 'My answer was cut off. Send it again.');
    // What fetch throws when there is no connection.
    if (error instanceof TypeError) return t('cowork_task.talk.offline', 'I could not be reached. Check your connection and send it again.');
    return errorMessage(error) || t('cowork_task.failed', 'That did not work. Try again.');
}

/** The lines on screen, what Bee is told of them, and the sentence being typed. */
function useTranscript(id: string) {
    const input = useRef<HTMLTextAreaElement>(null);
    // Button confirmations are transient. They are never a turn sent back to Bee.
    const [notice, notify] = useState('');
    useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => notify(''), 8000);
        return () => clearTimeout(timer);
    }, [notice]);
    const [messages, setMessages] = useKept<Line[]>(id, 'messages', [], (list) => list.length === 0);
    const [text, setText] = useKept<string>(id, 'text', '', (value) => !value);
    const add = (...lines: Line[]) => setMessages((was) => [...was, ...lines].slice(-KEPT_MESSAGES));
    const say = (line: string, told?: string) => add({ role: 'assistant', text: line, ...(told ? { told } : {}) });
    const takeBack = (line: Line) => setMessages((was) => was.filter((m) => m !== line));
    const history: CoworkMessage[] = messages.slice(-6).map(({ role, text: shown, told }) => ({ role, text: (told ?? shown).slice(0, 2000) }));
    return { messages, text, setText, add, say, takeBack, history, input, notice, notify };
}

/** The change Bee works out and the yes to it, each told as it happens. */
function useChange(item: CoworkItem, say: (line: string) => void, t: TranslateFn) {
    const edit = useCoworkProposalActions(item.id);
    const proposals = useCoworkProposals(item.id);
    const client = useQueryClient();
    const once = useOnce();
    const proposal = proposals.data?.find(p => p.status === 'open' && p.reasonCode === 'owner_request');
    const request = (body: Parameters<typeof edit.requestChange.mutate>[0]) => edit.requestChange.mutate(body, {
        onSuccess: () => say(t('cowork_task.talk.change_ready', 'I worked your change out and tested it. Look at it and approve it: nothing changes before that.')),
        // Stopped by its owner: that is said where they stopped it.
        onError: (err) => { if (refusalCode(err) !== 'stopped') say(failureLine(err, t).slice(0, 2000)); },
    });
    /** Refused: said by Bee as well, since what it was about may be gone from the page by then (decided in another tab). */
    const refused = (err: unknown) => say(failureLine(err, t).slice(0, 2000));
    const approve = () => proposal && once(() => edit.approve.mutateAsync({ proposalId: proposal.id, fingerprint: proposal.fingerprint })
        .then(() => {
            say(t('cowork_task.talk.change_applied', 'Done. Your change is in the steps, and holds from the next run on.'));
            // It is in the instructions and in the history from now on as well.
            void client.invalidateQueries({ queryKey: ['cowork'] });
        }, refused));
    const discard = () => proposal && once(() => edit.dismiss.mutateAsync(proposal.id)
        .then(() => say(t('cowork_task.talk.change_discarded', 'Fine, I left the steps as they are.')), refused));
    return { edit, proposal, request, approve, discard, readError: proposals.error };
}

/** A change that failed while nobody on this page waited for it (after a reload) is told once, as it ends. */
function useFailedChange(job: PlanJob | null, followed: boolean, say: (line: string) => void, t: TranslateFn) {
    const tell = useRef<(line: string) => void>(say);
    useLayoutEffect(() => { tell.current = say; });
    const running = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (job?.kind !== 'change') return;
        if (job.status === 'running') { running.current = job.id; return; }
        if (running.current !== job.id) return;
        running.current = null;
        if (!followed && job.status === 'failed') tell.current(job.error || t('cowork_task.failed', 'That did not work. Try again.'));
    }, [job, followed, t]);
}

/** Which steps the next message is about, as long as those steps are the ones on screen. */
function useSelection(fingerprint: string | undefined) {
    const [selection, setSelection] = useState<{ fingerprint?: string; ids: string[] }>({ ids: [] });
    const selected = selection.fingerprint === fingerprint ? selection.ids : [];
    return { selected, pick: (ids: string[]) => setSelection({ fingerprint, ids }), scope: fingerprint && selected.length ? { stepIds: selected, fingerprint } : undefined };
}

interface PendingParts extends Pick<Options, 'item' | 'plan' | 'rebuild' | 't'> {
    say: (line: string) => void; request: ReturnType<typeof useChange>['request']; update: ReturnType<typeof useCoworkItemActions>['change'];
    /** Why nothing can be changed now; null when it can. */
    ready: () => string | null;
}

/** What Bee was told before the first approval and is not in the instructions yet, one line each. */
function usePending({ item, plan, rebuild, t, say, request, update, ready }: PendingParts) {
    const [lines, setLines] = useKept<string[]>(item.id, 'pending', [], (list) => list.length === 0);
    const hold = (line: string) => {
        setLines((was) => (was.includes(line) ? was : [...was, line]));
        say(pendingReply(plan, t));
    };
    const clear = () => setLines([]);
    const save = () => {
        const why = lines.length === 0 ? null : ready();
        if (why) say(why);
        if (why || lines.length === 0) return;
        const told = lines.join('\n\n');
        // Approved meanwhile: the change goes the way every change of approved steps goes, tested before it holds.
        if (plan?.upToDate) { clear(); request({ instruction: told }); return; }
        // Joined with the instructions as they are NOW: what was edited since stays.
        update.mutate({ prompt: [item.prompt, told].filter(Boolean).join('\n\n') }, { onSuccess: () => {
            clear();
            say(plan?.draft
                ? t('cowork_task.talk.saved_test', 'Saved in the instructions. I’m making the steps again and test them once; nothing is sent.')
                : t('cowork_task.talk.saved', 'Saved in the instructions.'));
            if (plan?.draft) rebuild();
        } });
    };
    return { lines, hold, clear, save };
}

/** Everything that can be changed by telling Bee: the steps, the instructions, the clock. */
function useChanges(options: Options, say: (line: string, told?: string) => void) {
    const { item, plan, job, live, rebuild, t } = options;
    const work = useChange(item, say, t);
    const { edit, proposal } = work;
    const update = useCoworkItemActions(item.id).change;
    const clock = useConversationClock(item, live, update, say, t);
    useFailedChange(job, edit.requestChange.isPending || edit.requestChange.isError, say, t);
    const steps = useSelection(plan?.draft?.fingerprint);
    const busy = edit.requestChange.isPending || edit.approve.isPending || edit.dismiss.isPending || update.isPending;
    const ready = () => {
        if (!plan) return t('cowork_task.talk.no_steps', 'I could not load the steps, so I cannot change them now. Try again in a moment.');
        return live || busy ? t('cowork_task.orb.wait_edit', 'I can change the steps when the current work finishes.') : null;
    };
    const pending = usePending({ item, plan, rebuild, t, say, request: work.request, update, ready });
    const change = (instruction: string, remove?: CoworkReply['remove']) => {
        const why = ready();
        if (why) return say(why);
        if (proposal) return say(t('cowork_task.talk.change_first', 'A change is ready and waits for your yes. Approve or discard it first.'));
        if (remove && remove.fingerprint !== plan?.draft?.fingerprint) return say(t('cowork_task.orb.steps_changed', 'The steps changed. Select them again.'));
        if (plan?.upToDate) return work.request(remove ? {remove} : { instruction, scope: steps.scope });
        pending.hold(remove ? removalOf(plan, remove.stepIds, t) : instructionOf(plan, steps.selected, instruction, t));
    };
    const deciding = edit.approve.isPending ? 'applying' as const : edit.dismiss.isPending ? 'discarding' as const : null;
    return { work, proposal, update, clock, steps, busy, pending, change, deciding };
}

export default function useTaskConversation(options: Options) {
    const { item, view, select, openTask, changeShown, t } = options;
    const talk = useTranscript(item.id);
    const { say } = talk;
    const destinations = useOrbDestinations(select, openTask, t);
    const changes = useChanges(options, say);
    const { work, clock, steps, pending } = changes;
    const [responses, setResponses] = useState<string[]>([]);
    const [failure, setFailure] = useState('');
    const dialog = useCoworkConversation(item.id);
    const answered = (answer: CoworkReply, message: string) => {
        setResponses(answer.responses ?? []);
        const shown = destinations.receive(answer);
        say(shown, answer.tasks?.length ? [shown, ...answer.tasks.map(task => task.title)].join('\n') : undefined);
        if (answer.action === 'when' && answer.schedule) clock.propose(answer.schedule);
        else if (answer.action === 'change') changes.change(answer.instruction, answer.remove);
        else if (answer.action !== 'answer') select(answer.action, message, answer.section);
    };
    // The answer is acted on as the assignment is when it arrives, not as it was when the question was sent.
    const latest = useRef(answered);
    useLayoutEffect(() => { latest.current = answered; });
    /** What was open as a question is answered, or given up, before anything new is asked. */
    const settleOpenQuestion = () => {
        setResponses([]);
        setFailure('');
        clock.cancel();
        destinations.clear();
        if (view !== 'settings' && isOperation(view)) select('overview');
    };
    const yesToOpenQuestion = (message: string): (() => void) | null => {
        if (!saysYes(message)) return null;
        if (pending.lines.length > 0 && !changes.proposal) return pending.save;
        if (clock.schedule) return clock.confirm;
        if (!changes.proposal) return null;
        // A yes holds for what can be read: first it is shown.
        return changeShown ? () => work.approve() : () => {
            say(t('cowork_task.talk.change_look_first', 'Here is the change. Look at it and say yes again, or press Approve.'));
            select('overview');
        };
    };
    /** Something that was pressed or said is done: an answer that failed before it is not what stands open any more. */
    const settled = <A extends unknown[]>(act: (...args: A) => unknown) => (...args: A) => { setFailure(''); act(...args); };
    const send = (messageOverride?: string, sendOptions?: {keepDraft: boolean}) => {
        const message = (messageOverride ?? talk.text).trim();
        if (!message || dialog.isPending || steps.selected.length > 100) return;
        talk.notify('');
        if (!sendOptions?.keepDraft) talk.setText('');
        const line: Line = { role: 'user', text: message };
        talk.add(line);
        const yes = yesToOpenQuestion(message);
        if (yes) return settled(yes)();
        settleOpenQuestion();
        dialog.mutate({message, view, scope: steps.scope, history: talk.history}, {
            onSuccess: answer => latest.current(answer, message),
            onError: (err) => {
                // The sentence goes back to the box, so sending it again does not show it twice.
                talk.takeBack(line);
                talk.setText(current => current || message);
                setFailure(failureLine(err, t));
            },
        });
    };
    const askRecipient = () => {
        steps.pick([]);
        say(t('cowork_task.orb.ask_recipient', 'Who should receive the result?'));
        select('overview');
    };
    return {
        responses, destinations, clock, text: talk.text, setText: talk.setText, say, send, askRecipient, dialog, failure,
        notice: talk.notice, notify: talk.notify, input: talk.input,
        /** Keep an unfinished draft and focus the actual input in this assignment. */
        suggest: (sentence: string) => {
            if (talk.text.trim() && talk.text !== sentence) talk.notify(t('cowork_task.talk.kept_draft', 'Your draft is still here. Send or clear it first to use the suggestion.'));
            talk.setText(current => current.trim() ? current : sentence.slice(0, 2000));
            talk.input.current?.focus();
        },
        messages: dialog.partial ? [...talk.messages, {role: 'assistant' as const, text: dialog.partial}] : talk.messages,
        selected: steps.selected, pick: (ids: string[]) => { destinations.clear(); steps.pick(ids); },
        busy: changes.busy, changing: work.edit.requestChange.isPending, deciding: changes.deciding, saving: changes.update.isPending,
        proposal: changes.proposal, approve: settled(work.approve), discard: settled(work.discard), request: settled(work.request),
        error: changes.update.error ?? work.readError,
        pending: pending.lines, savePending: settled(pending.save), clearPending: () => { pending.clear(); steps.pick([]); },
    };
}
export type TaskConversation = ReturnType<typeof useTaskConversation>;
