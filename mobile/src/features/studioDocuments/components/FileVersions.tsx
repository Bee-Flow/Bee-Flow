/**
 * A library file's versions, newest first: when, how it came to be, and per
 * version open, download and (for whoever may change the file) restore it as
 * the newest. Bounded by the server's version cap, so a plain list.
 */

import React, { useState } from 'react';

import { timeAgo, useTranslation } from '@/core/i18n';
import { ActionMenu, Badge, ListRow, Section, type ActionMenuItem } from '@/shared/ui';

import type { FileVersion } from '../api/libraryReaders';
import { versionOrigin } from '../model/versionWords';

export interface FileVersionsProps {
    versions: FileVersion[];
    canEdit: boolean;
    onOpen: (version: FileVersion) => void;
    onDownload: (version: FileVersion) => void;
    onRestore: (version: FileVersion) => void;
}

export function FileVersions({ versions, canEdit, onOpen, onDownload, onRestore }: FileVersionsProps) {
    const t = useTranslation();
    const [picked, setPicked] = useState<FileVersion | null>(null);
    const newest = versions[0]?.version ?? 0;
    const items = (v: FileVersion): ActionMenuItem[] => [
        { id: 'open', label: t('chat_file_viewer.open', 'Open'), icon: 'Eye', onPress: () => onOpen(v) },
        { id: 'download', label: t('chat_file_viewer.download', 'Download'), icon: 'Download', onPress: () => onDownload(v) },
        ...(canEdit && v.version !== newest
            ? [{ id: 'restore', label: t('chat_file_viewer.restore', 'Restore this version'), icon: 'RotateCcw' as const, onPress: () => onRestore(v) }]
            : []),
    ];
    return (
        <Section title={t('documents.history', 'History')}>
            {versions.map((v) => (
                <ListRow
                    key={v.version}
                    title={t('chat_file_viewer.version', 'Version {version}', { version: v.version })}
                    subtitle={versionOrigin(t, v)}
                    meta={timeAgo(v.createdAt)}
                    trailing={v.version === newest ? <Badge label={t('chat_sources.newest', 'Newest')} /> : undefined}
                    onPress={() => setPicked(v)}
                    testID={`file-version-${v.version}`}
                />
            ))}
            <ActionMenu
                visible={picked !== null}
                onClose={() => setPicked(null)}
                title={picked ? t('chat_file_viewer.version', 'Version {version}', { version: picked.version }) : undefined}
                items={picked ? items(picked) : []}
            />
        </Section>
    );
}
