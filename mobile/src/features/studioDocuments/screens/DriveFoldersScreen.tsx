/**
 * Connected folders: the OneDrive and Nextcloud folders the person connected
 * on the web, each opened here read-only. A locked folder (zero knowledge
 * without the session key) or one that cannot be read now says so.
 * Connecting a folder needs the drive's folder picker and stays on the web.
 */

import { useRouter } from 'expo-router';
import React from 'react';
import type { ListRenderItem } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { QueryList } from '@/shared/patterns';
import { Icon, ListRow, Screen, ScreenHeader } from '@/shared/ui';

import type { DriveConnection } from '../api/driveFolders';
import { useDriveConnections } from '../hooks/driveFolders';

const providerName = (t: TranslateFn, c: DriveConnection) =>
    c.provider === 'onedrive' ? t('mobile.studio_documents.onedrive', 'OneDrive') : t('mobile.studio_documents.nextcloud', 'Nextcloud');

function ConnectionRow({ connection }: { connection: DriveConnection }) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const readable = connection.status === 'ok' && !connection.locked;
    const state = readable ? '' : ` · ${t('mobile.studio_documents.folder_unavailable', 'Not available now')}`;
    return (
        <ListRow
            title={connection.label ?? t('mobile.studio_documents.locked_folder', 'Locked folder')}
            subtitle={`${providerName(t, connection)}${state}`}
            leading={<Icon name="FolderOpen" size={20} color={theme.colors.accentText} />}
            disabled={!readable}
            onPress={() => router.push({ pathname: '/documents/folders/[id]', params: { id: connection.id, name: connection.label ?? '' } })}
            testID={`drive-connection-${connection.id}`}
        />
    );
}
const renderRow: ListRenderItem<DriveConnection> = ({ item }) => <ConnectionRow connection={item} />;
const keyOf = (c: DriveConnection) => c.id;

export function DriveFoldersScreen() {
    const t = useTranslation();
    const query = useDriveConnections();
    return (
        <Screen edges={['top', 'bottom']}>
            <ScreenHeader title={t('mobile.studio_documents.folders', 'Connected folders')} subtitle={t('mobile.studio_documents.folders_sub', 'Your OneDrive and Nextcloud folders, to read here.')} />
            <QueryList
                query={{ ...query, data: query.data ?? (query.data === null ? [] : undefined) }}
                keyExtractor={keyOf}
                renderItem={renderRow}
                empty={{
                    icon: 'FolderOpen',
                    title: t('mobile.studio_documents.no_folders', 'No connected folders'),
                    message: t('mobile.studio_documents.connect_on_web', 'Connect a OneDrive or Nextcloud folder in Documents on the web; it shows here.'),
                }}
            />
        </Screen>
    );
}
