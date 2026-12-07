/**
 * The conversation screen: header, transcript, what the live turn says, and
 * the composer. The conversation itself — transcript, stream, send, retry —
 * is useDirectChat; the settings are useComposerSettings.
 *
 * Nothing here subscribes to the streaming text. The transcript's streaming
 * cell does, and the notices subscribe to their own fields, so a flush does
 * not re-render the header, the composer or any finished answer.
 *
 * Leaving while an answer is being written asks first (useAnswerLeaveGuard):
 * the screen's stream closes with it, which stops the answer, and some
 * providers then save nothing of the turn.
 */

import { Stack, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { consumePendingShare, describeSharedPayload } from '@/features/search';
import { Icon, IconButton, Screen, ScreenHeader, useToast } from '@/shared/ui';

import { Composer } from '../components/composer/Composer';
import { IncognitoBanner } from '../components/incognito/IncognitoBanner';
import { IncognitoToggle } from '../components/incognito/IncognitoToggle';
import { ChatBody } from '../components/transcript/ChatBody';
import { TurnNotices } from '../components/transcript/TurnNotices';
import { ChatPlaceContext, useChatPlaceOf } from '../hooks/chatPlace';
import { useAnswerLeaveGuard } from '../hooks/useAnswerLeaveGuard';
import { useChatScreenState } from '../hooks/useChatScreenState';
import { useChatSurface } from '../hooks/useChatSurface';
import { useConversationGrounding } from '../hooks/useComposerSettings';
import type { Attachment } from '../model/types';

export interface ChatScreenProps {
    /** A conversation id, or `new`. */
    id: string | undefined;
    /** Knowledge bases to start with, comma-separated ("Ask about this" routes with ?kb=). */
    kb?: string;
    /** A message from the home screen's composer, sent once on mount. */
    draft?: string;
    /** A project a new chat starts in (a project's "New chat" routes with ?project=). */
    project?: string;
    /** The home composer's brain switch was off when the draft was sent. */
    memoryOff?: boolean;
    /** A Documents page the chat is about (`docKind`: notebook, page or deck). Bee reads only that document. */
    doc?: string;
    docKind?: string;
    /** The chat starts incognito: nothing of it is stored. */
    incognito?: boolean;
    /** The draft asks for an image (the home composer's Image switch was on). */
    draftImage?: boolean;
}

/** The header's title: the conversation's own, else what a blank screen is. */
function screenTitle(title: string | null | undefined, isNew: boolean, t: ReturnType<typeof useTranslation>): string {
    if (title) return title;
    return isNew ? t('mobile.chat.new_chat', 'New chat') : t('mobile.chat.title', 'Chat');
}

/**
 * Text and files handed over by Android's share sheet. Drained ONCE, on
 * mount, and only into a new chat: `consumePendingShare` clears the staged
 * payload as it returns it, so a re-render cannot re-attach the same file.
 */
function useSharedDraft(isNew: boolean): { text: string; attachments: Attachment[] } {
    const [shared] = useState(() => {
        const payload = isNew ? consumePendingShare() : null;
        const content = payload ? describeSharedPayload(payload) : null;
        return {
            text: content?.text ?? '',
            attachments: (content?.files ?? []).map((file) => ({
                name: file.name,
                mimeType: file.mimeType,
                // The share sheet reports null for a size it could not
                // determine; encodeAttachments measures it after the read.
                size: file.size ?? undefined,
                // Already a readable local path, resized and encoded at send
                // time like any other pick.
                uri: file.uri,
            })),
        };
    });
    return shared;
}

export function ChatScreen(props: ChatScreenProps) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const { toast } = useToast();
    const { composer, incognito, setIncognito, memory, tiers, chat, tools } = useChatScreenState(props);
    const shared = useSharedDraft(chat.isNew);
    const { conversationId, query, stream } = chat;
    const conversation = query.data;
    useConversationGrounding(composer.ground, conversationId, conversation?.knowledgeBaseIds);
    useAnswerLeaveGuard(stream.streaming, conversationId);

    const surface = useChatSurface({
        conversationId,
        streaming: stream.streaming,
        tiers: composer.tiers,
        conversation: chat.conversation,
        incognito,
        onRetry: chat.handleRetry,
        onEdit: chat.handleEdit,
        onSend: (text) => chat.handleSend(text, []),
        kbRefusal: composer.kbRefusal,
        thread: conversation?.shared_scope === 'project' ? { title: conversation.title } : null,
    });
    const place = useChatPlaceOf(conversationId, conversation);
    const extras = useMemo(() => ({ ...surface.extras, ...tools }), [surface.extras, tools]);
    const canSwitchIncognito = chat.isNew && chat.messages.length === 0 && !stream.streaming;
    const openDetails = useCallback(() => router.push(`/chat/${conversationId}/details`), [router, conversationId]);
    const openVoice = useCallback(() => router.push('/voice'), [router]);

    return (
        <Screen edges={['top', 'bottom']} avoidKeyboard>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader
                title={screenTitle(conversation?.title, chat.isNew, t)}
                // Only while streaming, and only in words: what a person wants
                // to know is that it is still going, not the server's stage.
                subtitle={stream.streaming ? t('mobile.chat.working', 'Working on it…') : undefined}
                onPressTitle={conversationId ? openDetails : undefined}
                titleHint={t('mobile.chat.details_hint', "Opens this conversation's details")}
                actions={
                    <IconButton
                        icon={<Icon name="EllipsisVertical" size={20} color={theme.colors.textPrimary} />}
                        accessibilityLabel={t('mobile.chat.options', 'Conversation options')}
                        onPress={() => (conversationId ? openDetails() : toast(t('mobile.chat.send_first', 'Send a message first')))}
                    />
                }
            />

            {incognito ? <IncognitoBanner /> : null}

            <ChatPlaceContext.Provider value={place}>
                <ChatBody chat={chat} actions={surface.actions} />
            </ChatPlaceContext.Provider>

            <TurnNotices store={stream.store} onResolveDlp={stream.resolveDlp} />

            {canSwitchIncognito ? (
                <View style={styles.switchRow}>
                    <IncognitoToggle on={incognito} onChange={setIncognito} />
                </View>
            ) : null}

            <Composer
                onSend={chat.handleSend}
                memory={memory}
                onStop={stream.stop}
                streaming={stream.streaming}
                settings={composer.settings}
                onSettingsChange={composer.onSettingsChange}
                tiers={tiers}
                knowledgeBaseNames={composer.knowledgeBaseNames}
                onVoice={openVoice}
                // The server could not open this conversation's history with
                // this session's key: nothing it answers can be saved.
                disabledReason={chat.locked ? t('mobile.chat.history_locked', 'This conversation cannot be continued on this device: its history could not be unlocked.') : undefined}
                initialText={shared.text}
                initialAttachments={shared.attachments}
                extras={extras}
            />
        </Screen>
    );
}

const styles = StyleSheet.create({
    switchRow: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 12, paddingBottom: 4 },
});
