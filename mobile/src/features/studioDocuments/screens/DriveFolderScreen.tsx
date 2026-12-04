/**
 * One level of a connected folder, live from the drive: folders open a level
 * deeper, a file opens read-only (a Word, PowerPoint or .xls file as the
 * converter's PDF, anything else as it is, handed to an app that shows it).
 */

import { useRouter } from 'expo-router';
import React, { createContext, useContext } from 'react';
import type { ListRenderItem } from 'react-native';

import { timeAgo, useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { formatBytes } from '@/shared/lib/bytes';
import { QueryList } from '@/shared/patterns';
import { Icon, ListRow, Screen, ScreenHeader } from '@/shared/ui';

import type { DriveItem } from '../api/driveFolders';
import { useDriveFileOpen, useDriveItems } from '../hooks/driveFolders';
import { familyIcon, familyOfFileName } from '../model/families';

interface Ctx {
    connectionId: string;
    open: (item: DriveItem) => void;
    busy: boolean;
}
const ItemContext = createContext<Ctx>({ connectionId: '', open: () => undefined, busy: false });

function ItemRow({ item }: { item: DriveItem }) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const { connectionId, open, busy } = useContext(ItemContext);
    const folder = item.type === 'folder';
    const family = folder ? null : familyOfFileName(item.name);
    const go = () =>
        folder ? router.push({ pathname: '/documents/folders/[id]', params: { id: connectionId, parent: item.ref, name: item.name } }) : open(item);
    return (
        <ListRow
            title={item.name}
            subtitle={folder ? t('knowledge.cloud.summary_folder', 'Folder') : formatBytes(item.size ?? 0)}
            meta={folder ? undefined : timeAgo(item.modifiedAt)}
            leading={<Icon name={folder ? 'Folder' : family ? familyIcon(family) : 'File'} size={20} color={theme.colors.accentText} />}
            disabled={!folder && (!item.canOpen || busy)}
            chevron={folder}
            onPress={go}
            testID={`drive-item-${item.name}`}
        />
    );
}
const renderRow: ListRenderItem<DriveItem> = ({ item }) => <ItemRow item={item} />;
const keyOf = (item: DriveItem) => `${item.type}:${item.ref}`;

export function DriveFolderScreen({ connectionId, parent, name }: { connectionId: string; parent?: string; name?: string }) {
    const t = useTranslation();
    const listing = useDriveItems(connectionId, parent);
    const opener = useDriveFileOpen(connectionId);
    return (
        <Screen edges={['top', 'bottom']}>
            <ScreenHeader title={name || t('mobile.studio_documents.folders', 'Connected folders')} />
            <ItemContext.Provider value={{ connectionId, open: opener.open, busy: opener.busy }}>
                <QueryList
                    query={{ ...listing, data: listing.items }}
                    keyExtractor={keyOf}
                    renderItem={renderRow}
                    listProps={{ onEndReached: () => void (listing.hasNextPage && !listing.isFetchingNextPage && listing.fetchNextPage()), onEndReachedThreshold: 0.5 }}
                    empty={{ icon: 'FolderOpen', title: t('mobile.studio_documents.empty_folder', 'This folder is empty') }}
                />
            </ItemContext.Provider>
        </Screen>
    );
}
