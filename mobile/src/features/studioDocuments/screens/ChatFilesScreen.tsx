/**
 * Files from my chats: the files and pictures the person's chats hold (the
 * web overview's chat rows), newest chats first, a window at a time. A row
 * opens the file, keeps it in Documents with its versions, or goes back to
 * its chat.
 */

import { useRouter } from 'expo-router';
import React, { createContext, useContext, useState } from 'react';
import type { ListRenderItem } from 'react-native';

import { timeAgo, useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { QueryList } from '@/shared/patterns';
import { ActionMenu, Button, Icon, ListRow, Screen, ScreenHeader } from '@/shared/ui';

import { useChatFileActs, useChatFiles } from '../hooks/useChatFiles';
import { canKeep, chatOf, type ChatFileItem } from '../model/chatFiles';
import { familyIcon } from '../model/families';
import { familyLabel } from '../model/rowWords';

const PickContext = createContext<(item: ChatFileItem) => void>(() => undefined);

function ChatFileRow({ item }: { item: ChatFileItem }) {
    const t = useTranslation();
    const theme = useTheme();
    const pick = useContext(PickContext);
    const title = item.conversation.title || t('documents_overview.origin.untitled_chat', 'Untitled chat');
    const versions = item.versions > 1 ? ` · ${t('mobile.studio_documents.versions_count', '{count} versions', { count: item.versions })}` : '';
    return (
        <ListRow
            title={item.name}
            subtitle={`${familyLabel(t, item.family)} · ${t('documents_overview.origin.from_chat', 'From chat ‘{title}’', { title })}${versions}`}
            meta={timeAgo(item.at)}
            wrapTitle
            chevron={false}
            leading={<Icon name={familyIcon(item.family)} size={20} color={theme.colors.accentText} />}
            onPress={() => pick(item)}
            testID={`chat-file-${item.id}`}
        />
    );
}
const renderRow: ListRenderItem<ChatFileItem> = ({ item }) => <ChatFileRow item={item} />;
const keyOf = (item: ChatFileItem) => item.id;

export function ChatFilesScreen() {
    const t = useTranslation();
    const router = useRouter();
    const files = useChatFiles();
    const acts = useChatFileActs();
    const [picked, setPicked] = useState<ChatFileItem | null>(null);
    const older = files.hasNextPage ? (
        <Button
            label={t('mobile.studio_documents.older_chats', 'Also show files from older chats')}
            variant="ghost"
            disabled={files.isFetchingNextPage}
            onPress={() => void files.fetchNextPage()}
        />
    ) : null;
    return (
        <Screen edges={['top', 'bottom']}>
            <ScreenHeader title={t('mobile.studio_documents.chat_files', 'From my chats')} subtitle={t('mobile.studio_documents.chat_files_sub', 'The files and pictures in your chats.')} />
            <PickContext.Provider value={setPicked}>
                <QueryList
                    query={{ ...files, data: files.items }}
                    keyExtractor={keyOf}
                    renderItem={renderRow}
                    ListFooterComponent={older}
                    empty={{ icon: 'MessagesSquare', title: t('mobile.studio_documents.no_chat_files', 'No files in your chats yet') }}
                />
            </PickContext.Provider>
            <ActionMenu
                visible={picked !== null}
                onClose={() => setPicked(null)}
                title={picked?.name}
                items={
                    picked
                        ? [
                              { id: 'open', label: t('chat_file_viewer.open', 'Open'), icon: 'Eye', disabled: acts.busy, onPress: () => acts.open(picked) },
                              ...(canKeep(picked)
                                  ? [
                                        {
                                            id: 'keep',
                                            label: picked.conversation.projectId
                                                ? t('documents_overview.save_to_project', 'Save to the project')
                                                : t('mobile.studio_documents.keep', 'Keep in Documents'),
                                            icon: 'FolderOpen' as const,
                                            disabled: acts.busy,
                                            onPress: () => acts.keep(picked),
                                        },
                                    ]
                                  : []),
                              { id: 'chat', label: t('mobile.studio_documents.go_to_chat', 'Go to the chat'), icon: 'MessageSquare', onPress: () => router.push(chatOf(picked.conversation)) },
                          ]
                        : []
                }
            />
        </Screen>
    );
}
