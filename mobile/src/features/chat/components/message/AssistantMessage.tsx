/**
 * The assistant's answer, in the web's order (MessageItem): the investigation behind it (Investigate), the reasoning,
 * what it did (tools), what its web searches found, anything it wanted to do and was held from, the drafts
 * and maps it prepared, the answer itself, what it made (images, audio,
 * video, files), where the answer came from, how it got there, and the
 * actions under it.
 *
 * Full width with no background: the answer is the content of the screen.
 */

import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { AnswerCards } from '@/features/chat/components/cards/AnswerCards';
import { ToolConfirmCard } from '@/features/chat/components/cards/ToolConfirmCard';
import { useTranscriptActions } from '@/features/chat/hooks/transcriptActions';
import { stepsInTrace } from '@/features/chat/mirror/stepsPlacement';
import { answerText } from '@/features/chat/model/answer';
import type { ChatMessage } from '@/features/chat/model/types';
import { useToast } from '@/shared/ui';

import { ActivityCard } from './ActivityCard';
import { AnswerBody } from './AnswerBody';
import { AnswerChips } from './AnswerChips';
import { AnswerTrace } from './AnswerTrace';
import { MessageActions } from './MessageActions';
import { ResearchCard } from './ResearchCard';
import { StoppedNote } from './StoppedNote';
import { ThinkingPanel } from './ThinkingPanel';
import { WebSourcesStrip } from './WebSourcesStrip';

const makeStyles = (theme: Theme) => ({
    answer: { paddingHorizontal: theme.spacing.lg, paddingVertical: theme.spacing.sm },
});

export function AssistantMessage({ message }: { message: ChatMessage }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const { onRetry, onToolDecision, toolDecisions } = useTranscriptActions();

    // Where the steps stand (the web's rule, mirror/stepsPlacement.ts): live above while the answer is written, then
    // only inside "How I got this answer"; a failed or cut-off answer keeps them above.
    const stepsBelow = stepsInTrace({
        streaming: Boolean(message.streaming),
        failed: Boolean(message.error),
        cutOff: Boolean(message.interrupted),
        traceShown: Boolean(message.content),
    });

    const copy = () => {
        void Clipboard.setStringAsync(answerText(message));
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        toast(t('mobile.chat.copied', 'Copied'));
    };

    return (
        <View style={styles.answer}>
            {/* An Investigate run: the plan and steps before its answer, live and once stored. */}
            {message.research ? <ResearchCard view={message.research} /> : null}
            <ThinkingPanel message={message} />
            {stepsBelow ? null : <ActivityCard message={message} />}
            {message.pendingToolCalls?.length ? (
                <ToolConfirmCard calls={message.pendingToolCalls} onDecide={onToolDecision} decided={toolDecisions} />
            ) : null}
            <AnswerBody message={message} onRetry={onRetry ? () => onRetry(message) : undefined} onLongPress={copy} />
            <AnswerCards message={message} />
            {/* The web sources of the answer: one row under its text, so the answer itself starts at the top. */}
            <WebSourcesStrip message={message} />
            <StoppedNote message={message} />
            <AnswerChips message={message} />
            <AnswerTrace message={message} withSteps={stepsBelow} />
            {message.streaming ? null : <MessageActions message={message} />}
        </View>
    );
}
