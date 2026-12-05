/**
 * The two places an `ask_user` card shows in a message (./AskFormCard.tsx, ./FormAnswersBubble.tsx):
 *
 *   AnswerAskForm     under the AI's answer: the card while it is open, one line once answered or passed by
 *   UserFormAnswers   in the person's message: the filled-in form instead of the text the AI read
 */
import AskFormCard from './AskFormCard';
import FormAnswersBubble from './FormAnswersBubble';
import { formStateOf, readAskForm, readFormAnswers, type Reply } from './askForm';

interface Msg { id?: string; role?: string; content?: string; askForm?: unknown; formAnswers?: unknown; isStreaming?: boolean }

export function AnswerAskForm({ msg, allMessages, onAnswer, busy }: {
    msg: Msg;
    allMessages: Msg[];
    onAnswer?: ((reply: Reply) => void) | null;
    busy?: boolean;
}) {
    const form = readAskForm(msg.askForm);
    if (!form) return null;
    const state = formStateOf(msg, allMessages);
    const said = (msg.content || '').trim();
    return (
        <AskFormCard
            key={form.id}
            form={form}
            state={state}
            onAnswer={onAnswer ?? null}
            busy={!!busy || !!msg.isStreaming}
            hideTitle={!!form.title && said === form.title}
        />
    );
}

/** The filled-in form for a message that carries one, else null (the message shows its text). */
export function userFormAnswersOf(msg: Msg) {
    return msg.role === 'user' ? readFormAnswers(msg.formAnswers) : null;
}

export function UserFormAnswers({ msg }: { msg: Msg }) {
    const answers = userFormAnswersOf(msg);
    return answers ? <FormAnswersBubble answers={answers} /> : null;
}
