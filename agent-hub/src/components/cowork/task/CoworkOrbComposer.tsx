import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { TaskMessageInput } from './TaskMessageInput';
export { TaskMessageInput } from './TaskMessageInput';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { TaskConversation } from './useTaskConversation';
import { cadenceLine } from '../coworkSchedule';
import { ALERT, BUTTON_PRIMARY, BUTTON_SECONDARY, LINK_INLINE, META } from '../coworkUi';
import { Failure } from './taskUi';

/** A question Bee asks before something changes: what it is about, the yes, and the way out. */
function Question({ children, label, yes, disabled, onYes, onNo, t }: { children: ReactNode; label: string; yes: string; disabled: boolean; onYes: () => void; onNo: () => void; t: TranslateFn }) {
    return <div className="cowork-chat-question" role="group" aria-label={label}>
        {children}
        <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON_PRIMARY} disabled={disabled} onClick={onYes}>{yes}</button>
            <button type="button" className={BUTTON_SECONDARY} disabled={disabled} onClick={onNo}>{t('cowork_task.edit.cancel', 'Cancel')}</button>
        </div>
    </div>;
}

function ClockReview({ clock, t }: {clock: TaskConversation['clock']; t: TranslateFn}) {
    if (!clock.schedule) return null;
    const label = t('cowork_task.orb.apply_clock', 'Apply schedule');
    return <Question label={label} yes={label} disabled={clock.disabled} onYes={clock.confirm} onNo={clock.cancel} t={t}>
        <p className="m-0" role="status">{cadenceLine(clock.schedule, t)}</p>
    </Question>;
}

/** What Bee was told and is not saved yet, with the button she names, wherever she is talked to. */
function PendingChange({ chat, makesSteps, live, t }: { chat: TaskConversation; makesSteps: boolean; live: boolean; t: TranslateFn }) {
    if (chat.pending.length === 0) return null;
    const label = makesSteps ? t('cowork_task.edit.save_test', 'Save and test') : t('cowork_task.edit.save', 'Save');
    const title = t('cowork_task.talk.not_saved', 'Not saved yet');
    return <Question label={title} yes={label} disabled={chat.busy || live} onYes={chat.savePending} onNo={chat.clearPending} t={t}>
        <p className={`m-0 ${META}`}>{title}</p>
        <ul className="m-0 list-none whitespace-pre-line p-0">{chat.pending.map((line) => <li key={line}>{line}</li>)}</ul>
    </Question>;
}

/** The choices Bee offers: the settings she means, or the assignments. */
function Destinations({ chat, t }: { chat: TaskConversation; t: TranslateFn }) {
    const { choices, tasks, pickChoice, openTask } = chat.destinations;
    if (choices.length) {
        const labels = {
            when: t('cowork_task.orb.schedule', 'Schedule'), what: t('cowork_home.activity.edit_brief', 'Edit assignment instructions'),
            uses: t('cowork_task.orb.apps_model', 'Apps and model'), sends: t('cowork_task.set.sends', 'Sends to'),
        };
        return <nav className="cowork-orb-choices" aria-label={t('cowork_task.set.heading', 'Settings')}>
            {choices.map(choice => <button type="button" key={choice} onClick={() => pickChoice(choice)}>{labels[choice]}<ChevronRight size={15} aria-hidden="true" /></button>)}
        </nav>;
    }
    if (!tasks.length) return null;
    return <nav className="cowork-orb-choices" aria-label={t('cowork_pages.back', 'Assignments')}>
        {tasks.map(task => <button type="button" key={task.id} onClick={() => openTask(task.id, task.shared)}>
            <span>{task.title}<small className="block text-[var(--text-secondary)]">{task.detail}</small></span><ChevronRight size={15} aria-hidden="true" />
        </button>)}
    </nav>;
}

/** Which steps the next message is about. */
function AboutSteps({ chat, t }: { chat: TaskConversation; t: TranslateFn }) {
    const count = chat.selected.length;
    if (!count) return null;
    const clear = t('cowork_task.talk.about_clear', 'About the whole assignment');
    return <p className={`m-0 flex items-center gap-1 ${META}`} role="status">
        {count === 1 ? t('cowork_task.talk.about_one', 'About 1 step') : t('cowork_task.talk.about', 'About {count} steps', { count })}
        <button type="button" className={LINK_INLINE} aria-label={clear} title={clear} onClick={() => chat.pick([])}><X aria-hidden="true" size={14} /></button>
    </p>;
}

export function ConversationHistory({ messages }: Pick<TaskConversation, 'messages'>) {
    const { t } = useTranslation();
    const log = useRef<HTMLDivElement>(null);
    const following = useRef(true);
    useLayoutEffect(() => {
        const box = log.current;
        if (!box) return;
        if (messages.at(-1)?.role === 'user') following.current = true;
        const follow = () => { if (following.current) box.scrollTop = box.scrollHeight; };
        follow();
        if (typeof ResizeObserver === 'undefined') return;
        const resize = new ResizeObserver(follow);
        resize.observe(box);
        if (box.firstElementChild) resize.observe(box.firstElementChild);
        return () => resize.disconnect();
    }, [messages]);
    if (!messages.length) return null;
    return <div ref={log} className="cowork-transcript" role="log" aria-label={t('cowork_task.talk.label', 'Conversation with Bee')}
        onScroll={e => {
            const box = e.currentTarget;
            following.current = box.scrollHeight - box.clientHeight - box.scrollTop < 24;
        }}>
        <div className="cowork-transcript-lines">{messages.map((message, index) => (
            <div key={index} role="group" aria-label={message.role === 'user' ? t('cowork_task.sends.you', 'You') : t('cowork_routines.home.bee', 'Bee')}
                className={'cowork-turn cowork-turn-' + message.role}>
                {message.role === 'user' ? message.text : <MarkdownRenderer content={message.text} />}
            </div>
        ))}</div>
    </div>;
}

interface ComposerProps {
    chat: TaskConversation;
    /** Saving what Bee was told makes the steps again and tests them. */
    makesSteps: boolean;
    live: boolean;
    /** Where a change that is ready is decided, when that is not on screen here. */
    onSeeChange?: () => void;
}

/** What stands open in the conversation: answers to choose, places to go, a question before something changes. */
function OpenQuestions({ chat, makesSteps, live, onSeeChange, t }: ComposerProps & { t: TranslateFn }) {
    return <>
        {chat.responses.length > 0 && <div className="cowork-answer-options">
            {chat.responses.map(value => <button type="button" key={value} className={BUTTON_SECONDARY} onClick={() => chat.send(value)}>{value}</button>)}
        </div>}
        <Destinations chat={chat} t={t} />
        <ClockReview clock={chat.clock} t={t} />
        <PendingChange chat={chat} makesSteps={makesSteps} live={live} t={t} />
        {chat.proposal && onSeeChange && <button type="button" className={`${BUTTON_PRIMARY} self-start`} onClick={onSeeChange}>{t('cowork_task.moment.look_at_change', 'Look at the change')}</button>}
    </>;
}

/** Talking to Bee about this assignment: the conversation, and every button she names in it, on each tab and in both views. */
export default function CoworkOrbComposer(props: ComposerProps) {
    const { t } = useTranslation();
    const { chat } = props;
    const tooMany = chat.selected.length > 100;
    return <div className="cowork-conversation">
        <div className="cowork-chat-context">
            <ConversationHistory messages={chat.messages} />
            <OpenQuestions {...props} t={t} />
            <Failure error={chat.error} t={t} />
            {chat.failure && <p role="alert" className={ALERT}>{chat.failure}</p>}
            {tooMany && <p role="alert" className={ALERT}>{t('cowork_task.orb.shorten', 'Select fewer steps or shorten the change.')}</p>}
            <AboutSteps chat={chat} t={t} />
        </div>
        {chat.notice && <p className="cowork-action-notice" role="status">{chat.notice}</p>}
        <TaskMessageInput text={chat.text} setText={chat.setText} send={chat.send} inputRef={chat.input} busy={chat.dialog.isPending || tooMany} />
    </div>;
}
