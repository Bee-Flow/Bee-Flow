/**
 * What fills the screen between the header and the composer: the transcript,
 * a spinner while the first fetch runs, the error, or the empty space an
 * empty thread is.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';


import type { TranscriptActions } from '@/features/chat/hooks/transcriptActions';
import type { useDirectChat } from '@/features/chat/hooks/useDirectChat';
import { ErrorState, LoadingState } from '@/shared/ui';

import { ChatTranscript } from './ChatTranscript';

export function ChatBody({ chat, actions }: { chat: ReturnType<typeof useDirectChat>; actions: TranscriptActions }) {
    const { query, conversationId, messages, stream } = chat;
    // Only with nothing to show: a new chat's id arrives with its first
    // answer, and the fetch that follows must not hide it.
    if (query.isLoading && conversationId && messages.length === 0) return <LoadingState />;
    if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
    // An empty thread is the composer and the space above it, as on the web.
    if (messages.length === 0) return <View style={styles.empty} />;
    return <ChatTranscript messages={messages} store={stream.store} actions={actions} />;
}

const styles = StyleSheet.create({ empty: { flex: 1 } });
