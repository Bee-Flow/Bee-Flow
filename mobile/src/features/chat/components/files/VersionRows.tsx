/** The versions of one file, newest first: tap one to look at it. */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import type { FileRowVersion } from '@/features/chat/model/chatFiles';
import { relativeTime } from '@/shared/lib/time';
import { Badge, Card, Divider, ListRow } from '@/shared/ui';

export function VersionRows({ versions, shown, onShow }: { versions: FileRowVersion[]; shown: number; onShow: (version: number) => void }) {
    const t = useTranslation();
    const theme = useTheme();
    const said = (v: FileRowVersion): string => {
        if (v.origin === 'upload') return t('chat_sources.added_by_you', 'Added by you');
        if (v.origin === 'restore') return t('chat_sources.restored_from', 'Restored from version {version}', { version: v.restoredFrom ?? 0 });
        return t('chat_sources.made_by_bee', 'Made by Bee');
    };
    return (
        <Card padded={false}>
            {versions.map((v, index) => (
                <View key={v.key}>
                    {index > 0 ? <Divider inset={theme.spacing.lg} /> : null}
                    <ListRow
                        title={t('chat_file_viewer.version', 'Version {version}', { version: v.version })}
                        subtitle={[said(v), v.at ? relativeTime(v.at) : ''].filter(Boolean).join(' · ')}
                        selected={v.version === shown}
                        chevron={false}
                        trailing={index === 0 ? <Badge label={t('chat_sources.newest', 'Newest')} tone="accent" /> : undefined}
                        onPress={() => onShow(v.version)}
                        testID={`file-version-${v.version}`}
                    />
                </View>
            ))}
        </Card>
    );
}
