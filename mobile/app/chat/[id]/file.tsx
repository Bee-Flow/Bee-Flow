/**
 * One file of a chat with its versions (see features/chat/screens/ChatFileScreen.tsx).
 * `name` is the file's name in the chat, `version` the one to look at first.
 */

import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { ChatFileScreen } from '@/features/chat';

export default function ChatFileRoute() {
    const { id, name, version } = useLocalSearchParams<{ id: string; name?: string; version?: string }>();
    const n = Number(version);
    return <ChatFileScreen id={id} name={name} version={Number.isSafeInteger(n) && n >= 1 ? n : undefined} />;
}
