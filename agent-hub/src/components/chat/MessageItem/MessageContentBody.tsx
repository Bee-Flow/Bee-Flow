import { messageContentToText } from '@/utils/messageShape';
import { withoutTemplatePick } from '../templatePick';
import MarkdownRenderer from '../../renderers/MarkdownRenderer';
import ActivityIndicator, { type ToolRow } from './ActivityIndicator';
import ChatErrorCard from './ChatErrorCard';
import { withoutFileLinks } from './fileLinks';
import StreamingTail from './StreamingTail';
import useTranslation from '@/hooks/useTranslation';
import type { ChatMessage } from './messageTypes';
import type { SkillSummary } from '@/hooks/useChatEngine/types';
import { useMemo } from 'react';
import { AnswerSourcesContext, NO_ANSWER_SOURCES } from '../webResults/answerSources';
import { webSourcesOfMessage } from '../webResults/messageSources';
import { mergeSearches } from '../webResults/webResultsModel';

/**
 * The non-tool message body: error card, rendered markdown, or the streaming
 * activity indicator. Lifted out of MessageItem/index.jsx.
 */
interface MessageContentBodyProps {
    msg: ChatMessage;
    /** The files of the conversation that have a card: a link to one in an answer is drawn as its text (fileLinks.ts). */
    fileNames?: ReadonlySet<string>;
    reasoningVisible: boolean;
    sessionSkills: SkillSummary[];
    /** "Try again" on the error card: the same as regenerating this answer. */
    onRetry?: (() => void) | null;
    /** "Report to my administrator" on the error card. */
    onReport?: (() => void) | null;
    /** "Try with another model" on the error card, over these tiers. */
    onRetryTier?: ((tierKey: string) => void) | null;
    modelTiers?: Record<string, { modelId?: string }>;
    /** An answer whose web sources may be shown: its links to them are drawn as source chips (../webResults/SourceChip.tsx). */
    webSources?: boolean;
}

/** A "Restore this version" row says it in the reader's language, not in the line the model reads back. */
function restoredLine(msg: ChatMessage, t: ReturnType<typeof useTranslation>['t']): string | null {
    const r = msg.fileRestore as { from?: unknown; version?: unknown } | undefined;
    if (!r || typeof r.from !== 'number' || typeof r.version !== 'number') return null;
    return t('chat_file_viewer.restored', 'Version {from} restored as version {version}.', { from: r.from, version: r.version });
}

/** A file from Documents put into this chat ("Ask Bee" there) says so in the reader's language, not in the model's line. */
function openedLine(msg: ChatMessage, t: ReturnType<typeof useTranslation>['t']): string | null {
    const o = msg.fileOpen as { name?: unknown; version?: unknown; canEdit?: unknown } | undefined;
    if (!o || typeof o.name !== 'string' || !o.name || typeof o.version !== 'number') return null;
    const vars = { name: o.name, version: o.version };
    return o.canEdit === true
        ? t('chat_file_viewer.opened_from_documents', '{name} (version {version}) from Documents is in this chat. Ask for a change and it becomes the next version in Documents.', vars)
        : t('chat_file_viewer.opened_from_documents_read', '{name} (version {version}) from Documents is in this chat. You may only read it there: a change is kept as a copy in this chat.', vars);
}

const MessageContentBody = ({ msg, fileNames, reasoningVisible, sessionSkills, onRetry = null, onReport = null, onRetryTier = null, modelTiers, webSources = false }: MessageContentBodyProps) => {
    const { t } = useTranslation();
    // The answer's web sources are known from the first search card on, so a citation is a chip while it is written.
    const sources = useMemo(() => (webSources ? mergeSearches(webSourcesOfMessage(msg).cards) : NO_ANSWER_SOURCES), [webSources, msg]);
    // NOT String(msg.content): on block content that yields the
    // literal "[object Object],[object Object]" users reported
    // in BFSF-307. Always read content through the walker.
    // A template picked in the composer travels as a last `[template:<id>]` line: not for the person's eyes.
    const said = restoredLine(msg, t) ?? openedLine(msg, t) ?? messageContentToText(msg.content);
    const raw = fileNames && msg.role !== 'user' ? withoutFileLinks(said, fileNames) : said;
    const errText = msg.role === 'user' ? withoutTemplatePick(raw) : raw;
    // BFSF-349: a turn that failed AFTER some of its tools ran keeps the reply
    // so far and the "done before the error" line, rendered as the answer they
    // are; the card below them holds only the error, and only the error decides
    // what kind of card it is (a tool named "Cancel subscription" is no
    // subscription problem).
    const afterActions = !!msg.isError && Number(msg.completedToolCount) > 0
        && typeof msg.errorDetail === 'string' && !!msg.errorDetail && errText.endsWith(msg.errorDetail);
    const cardText = (afterActions ? msg.errorDetail : errText) as string;
    const errorCard = msg.isError && errText ? (
        <ChatErrorCard
            text={cardText}
            afterActions={afterActions}
            completedToolCount={msg.completedToolCount}
            errorRef={typeof msg.errorRef === 'string' ? msg.errorRef : null}
            onRetry={onRetry}
            onRetryTier={onRetryTier}
            modelTiers={modelTiers}
            onReport={onReport}
            t={t}
        />
    ) : null;
    if (errorCard && afterActions) {
        const before = errText.slice(0, errText.length - (msg.errorDetail as string).length).trim();
        return (
            <>
                {before && <MarkdownRenderer content={before} isLoading={false} allowRemoteImages={msg.role === 'user'} />}
                {errorCard}
            </>
        );
    }
    // The person's own words are shown as typed: line breaks and indentation kept, long lines wrapped.
    // Text with an image in it keeps the rendered path, which is what shows the image.
    if (!errorCard && msg.role === 'user' && msg.content && !errText.includes('![')) {
        return <div className="whitespace-pre-wrap break-words" data-testid="user-message-text">{errText.trim()}</div>;
    }
    return errorCard || (msg.content ? (
        <>
            <AnswerSourcesContext.Provider value={sources}>
                <MarkdownRenderer content={Number(msg.images?.length) > 0 ? errText.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim() : errText} isLoading={msg.isStreaming} allowRemoteImages={msg.role === 'user'} />
            </AnswerSourcesContext.Provider>
            {/* Text has streamed and may stand still during a later step: the bottom of the message says what goes on. */}
            {msg.isStreaming && msg.role !== 'user' && <StreamingTail msg={msg} text={errText} sessionSkills={sessionSkills} />}
        </>
    ) : msg.isStreaming && (!msg.thinking || !reasoningVisible) ? (
        // BFSF-263: keep the indicator during a reasoning-only
        // phase whenever the ThinkingPanel is NOT visible —
        // in Simple Mode and in embeds the extracted
        // reasoning populates msg.thinking while content
        // stays empty, and hiding the indicator would leave
        // a frozen empty bubble for the whole think phase.
        <ActivityIndicator msg={msg as ChatMessage & { toolCall?: ToolRow | null; toolHistory?: ToolRow[]; currentPhase?: { stage: string; detail?: string } | null }} sessionSkills={sessionSkills} />
    ) : null);
};

export default MessageContentBody;
