/**
 * One real file in the library (Word, Excel, PowerPoint, PDF or a picture),
 * the web's file panel in Documents for a phone: what it is and where it
 * came from, Open (the PDF rendition, or the file itself, handed to an app
 * that shows it), its versions with their own open, download and restore,
 * and the file menu (ask Bee, download, a new version, a page to type in,
 * archive). A picture shows here. A reader sees it read-only.
 */

import { Image } from 'expo-image';
import React, { useState } from 'react';
import { StyleSheet } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useCurrentUser } from '@/core/auth/AuthProvider';
import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { formatBytes } from '@/shared/lib/bytes';
import { answerImage } from '@/shared/markdown/renderers/image/answerImage';
import { QueryScreen } from '@/shared/patterns';
import { Button, Icon, IconButton, InfoRow, ObjectHeader, Section, useToast } from '@/shared/ui';

import type { LibraryFileView } from '../api/libraryReaders';
import { FileMenu } from '../components/FileMenu';
import { FileVersions } from '../components/FileVersions';
import { useLibraryFile, useRestoreFileVersion } from '../hooks/libraryFiles';
import { useFileOpen } from '../hooks/useFileOpen';
import { familyIcon, familyOfRow } from '../model/families';
import { rowLine } from '../model/rowWords';

const styles = StyleSheet.create({ picture: { width: '100%', aspectRatio: 4 / 3, borderRadius: 8 } });

const asRow = (view: LibraryFileView, me: string) => ({ docType: 'file', kind: 'document' as const, file: view.file, userId: me, projectId: view.projectId, visibility: 'private' as const });

function Details({ view, me }: { view: LibraryFileView; me: string }) {
    const t = useTranslation();
    const picture = familyOfRow({ docType: 'file', file: view.file }) === 'image';
    const source = picture ? answerImage(`/api/studio-documents/${encodeURIComponent(view.id)}/file/download`) : null;
    return (
        <Section>
            {source ? <Image source={source} style={styles.picture} contentFit="contain" accessibilityLabel={view.name} /> : null}
            <InfoRow label={t('documents_overview.types', 'Type')} value={rowLine(t, asRow(view, me), me)} />
            <InfoRow label={t('mobile.studio_documents.size', 'Size')} value={formatBytes(view.file?.size ?? 0)} />
            {view.canEdit ? null : <InfoRow label={t('mobile.studio_documents.access', 'Access')} value={t('documents_overview.read_only', 'Read only')} tone="warning" />}
        </Section>
    );
}

export function LibraryFileScreen({ documentId }: { documentId: string }) {
    const t = useTranslation();
    const theme = useTheme();
    const { toast } = useToast();
    const me = useCurrentUser().id;
    const query = useLibraryFile(documentId);
    const view = query.data;
    const opener = useFileOpen(view);
    const [menu, setMenu] = useState(false);
    const restore = useRestoreFileVersion(documentId, {
        onSuccess: () => toast(t('mobile.studio_documents.version_restored', 'That version is the newest again.'), 'success'),
        onError: (error) => toast(describeError(error).message, 'error'),
    });
    return (
        <QueryScreen
            query={{ ...query, data: view ?? undefined, error: query.error ?? new Error(t('documents.not_found', 'Document not found.')) }}
            header={(loaded) => (
                <ObjectHeader
                    kind="document"
                    icon={familyIcon(familyOfRow({ docType: 'file', file: loaded?.file }))}
                    title={loaded?.name ?? ''}
                    status={loaded ? t('chat_file_viewer.version', 'Version {version}', { version: loaded.versions[0]?.version ?? 1 }) : undefined}
                    backLabel={t('documents.back', 'Back to Documents')}
                    primary={<Button label={t('chat_file_viewer.open', 'Open')} iconName="Eye" size="sm" disabled={!loaded || opener.busy} onPress={() => opener.open()} />}
                    extras={
                        <IconButton
                            icon={<Icon name="MoreVertical" size={20} color={theme.colors.textSecondary} />}
                            accessibilityLabel={t('mobile.studio_documents.more', 'More actions')}
                            onPress={() => setMenu(true)}
                        />
                    }
                />
            )}
        >
            {(loaded) => (
                <>
                    <Details view={loaded} me={me} />
                    <FileVersions
                        versions={loaded.versions}
                        canEdit={loaded.canEdit}
                        onOpen={(v) => opener.open(v)}
                        onDownload={(v) => opener.download(v)}
                        onRestore={(v) => restore.mutate(v.version)}
                    />
                    <FileMenu view={loaded} visible={menu} onClose={() => setMenu(false)} onDownload={() => opener.download()} />
                </>
            )}
        </QueryScreen>
    );
}
