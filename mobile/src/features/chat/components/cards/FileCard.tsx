/**
 * A file a tool built (the web's GeneratedFiles): which version it is and what
 * it was made from, Open (a file with versions or a PDF rendition opens in the
 * chat's file screen; a deck that also lives in the Studio opens there), Open in
 * Nextcloud Office when it has a web address, Save to Documents, and the file
 * itself, which on a phone goes to the share sheet ("Share or save…", said as
 * such) or, when it lives elsewhere, opens in the browser (hooks/useFileHandOff).
 */

import { useRouter } from 'expo-router';
import React from 'react';

import { authHeaders } from '@/core/api/client';
import { getServerUrl } from '@/core/api/server';
import { useTranslation } from '@/core/i18n';
import { useChatPlace } from '@/features/chat/hooks/chatPlace';
import { useSaveChatFile } from '@/features/chat/hooks/fileHooks';
import { useFileHandOff } from '@/features/chat/hooks/useFileHandOff';
import { badgeVersion, chatFileDownloadPath, madeFromLabel, versionLabel } from '@/features/chat/model/fileCard';
import { cardVersion, isPreviewableName } from '@/features/chat/model/fileVersions';
import { fileMeta, isDeck, mediaSource } from '@/features/chat/model/media';
import type { GeneratedFile } from '@/features/chat/model/types';
import { Button } from '@/shared/ui';

import { MediaCardFrame } from './MediaCardFrame';

const LIBRARY_FILE = '/api/studio-documents/';

/** Open: the file's versions in the chat's file screen, else its copy in the Studio. */
function OpenButton({ file }: { file: GeneratedFile }) {
    const t = useTranslation();
    const router = useRouter();
    const place = useChatPlace();
    const version = cardVersion(file);
    if (place && version && isPreviewableName(version.name)) {
        const params = { id: place.conversationId, name: version.name, version: String(version.version) };
        return <Button label={t('chat_file_viewer.open', 'Open')} size="sm" onPress={() => router.push({ pathname: '/chat/[id]/file', params })} />;
    }
    if (!file.documentId) return null;
    return <Button label={t('chat.files.open', 'Open')} size="sm" onPress={() => router.push(`/documents/${file.documentId}`)} />;
}

/** "Save to Documents" (to the project, for a project chat); not for a file that is in Documents already. */
function SaveButton({ file }: { file: GeneratedFile }) {
    const t = useTranslation();
    const place = useChatPlace();
    const save = useSaveChatFile();
    const name = file.officeOf?.name || file.name || '';
    if (!place || !name || !file.url || file.url.includes(LIBRARY_FILE)) return null;
    const label = place.projectId ? t('documents_overview.save_to_project', 'Save to the project') : t('documents_overview.save', 'Save to Documents');
    return (
        <Button
            label={label}
            iconName="Folder"
            size="sm"
            variant="secondary"
            onPress={() => void save({ conversationId: place.conversationId, name, projectId: place.projectId })}
        />
    );
}

export function FileCard({ file }: { file: GeneratedFile }) {
    const t = useTranslation();
    const { busy, openLink, actionFor } = useFileHandOff();
    const name = file.name || t('chat.files.file', 'File');
    const version = badgeVersion(file);
    const meta = [
        version === null ? null : versionLabel(version, t),
        madeFromLabel(file, t),
        fileMeta(file, (count) => t('chat.files.slides', '{count} slides', { count })),
    ].filter(Boolean).join(' · ');
    const path = chatFileDownloadPath(file);
    const source = path ? mediaSource({ url: path, mimeType: 'application/octet-stream' }, getServerUrl(), authHeaders()) : null;
    const action = actionFor(source, name);

    return (
        <MediaCardFrame icon={isDeck(file) ? 'Presentation' : 'FileText'} title={name} meta={meta}>
            <OpenButton file={file} />
            {file.webUrl ? (
                <Button label={t('chat.files.open_nextcloud', 'Open in Nextcloud Office')} size="sm" onPress={() => openLink(file.webUrl as string)} />
            ) : null}
            {action ? (
                <Button label={action.label} iconName={action.icon} size="sm" variant="secondary" loading={busy} onPress={action.onPress} />
            ) : null}
            <SaveButton file={file} />
        </MediaCardFrame>
    );
}
