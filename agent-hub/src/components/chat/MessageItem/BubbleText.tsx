/**
 * The words of a message bubble (./index.tsx): the text, or for a user message that answered an AI's ask_user
 * card the filled-in form (or pressed a button of an A2UI surface: that action), and under an answer its cards
 * (../askForm, ../a2ui).
 */
import { AnswerA2ui, isUserA2uiAction, UserA2uiAction } from '../a2ui/MessageA2ui';
import { AnswerAskForm, UserFormAnswers, userFormAnswersOf } from '../askForm/MessageAskForm';
import { errorCardActions } from './ChatErrorCard';
import MessageContentBody from './MessageContentBody';
import { cardFileNames } from './fileLinks';
import type { MessageItemProps } from './index';

export default function BubbleText({ p, isUser, reasoningVisible, onReport }: { p: MessageItemProps; isUser: boolean; reasoningVisible: boolean; onReport: () => void }) {
    const { msg, allMessages = [], sessionSkills = [] } = p;
    if (isUser && userFormAnswersOf(msg)) return <UserFormAnswers msg={msg} />;
    if (isUser && isUserA2uiAction(msg)) return <UserA2uiAction msg={msg} />;
    return (
        <>
            <MessageContentBody
                msg={msg}
                fileNames={isUser ? undefined : cardFileNames(allMessages)}
                reasoningVisible={reasoningVisible}
                sessionSkills={sessionSkills}
                webSources={!isUser && (p.showSources ?? true)}
                {...errorCardActions(!isUser, p.idx, p.onRetry, onReport, p.modelTiers)}
            />
            {!isUser && <AnswerAskForm msg={msg} allMessages={allMessages} onAnswer={p.onAnswerForm} busy={p.chatBusy} />}
            {!isUser && <AnswerA2ui msg={msg} allMessages={allMessages} onReply={p.onAnswerForm} busy={p.chatBusy} />}
        </>
    );
}
