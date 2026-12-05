/**
 * The body of a chat file's screen: the shown version's rendition and file, the
 * "Restore this version" banner on an older one, and the list of versions.
 */

import React, { useState } from 'react';
import { ScrollView } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useRestoreFileVersion } from '@/features/chat/hooks/fileHooks';
import { useFileHandOff } from '@/features/chat/hooks/useFileHandOff';
import type { FileRowVersion } from '@/features/chat/model/chatFiles';
import { downloadNameFor } from '@/features/chat/model/fileCard';
import { isPreviewableName, versionDownloadPath } from '@/features/chat/model/fileVersions';
import { Banner, Button, Section, Text, useToast } from '@/shared/ui';

import { FilePreviewPanel } from './FilePreviewPanel';
import { VersionRows } from './VersionRows';

export function FileVersionsView({ conversationId, versions, firstVersion }: { conversationId: string; versions: FileRowVersion[]; firstVersion?: number }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { toast } = useToast();
    const restore = useRestoreFileVersion(conversationId);
    const { busy, share } = useFileHandOff();
    const [picked, setPicked] = useState<number | null>(firstVersion ?? null);
    const newest = versions[0] as FileRowVersion;
    const shown = versions.find((v) => v.version === picked) ?? newest;
    const saveAs = downloadNameFor(shown.name, shown.version, newest.version, (v) => t('chat_file_steps.version_suffix', 'version {version}', { version: v }));

    const doRestore = () =>
        restore.mutate(shown.key, {
            onSuccess: (done) => {
                const made = (done.card?.officeOf as { version?: unknown } | undefined)?.version;
                setPicked(null);
                toast(t('chat_file_viewer.restored', 'Version {from} restored as version {version}.', { from: shown.version, version: typeof made === 'number' ? made : newest.version + 1 }), 'success');
            },
            onError: (err) => toast(describeError(err).message || t('chat_file_viewer.restore_failed', 'This version could not be restored. Try again.'), 'error'),
        });

    return (
        <ScrollView contentContainerStyle={styles.content}>
            <Text variant="caption" tone="secondary">
                {t('chat_file_viewer.version_of', 'Version {version} of {count}', { version: shown.version, count: versions.length })}
            </Text>
            {shown !== newest ? (
                <Banner
                    tone="info"
                    action={<Button label={restore.isPending ? t('chat_file_viewer.restoring', 'Restoring…') : t('chat_file_viewer.restore', 'Restore this version')} size="sm" loading={restore.isPending} onPress={doRestore} />}
                >
                    {t('chat_file_viewer.older_banner', 'You are looking at version {version}.', { version: shown.version })}
                </Banner>
            ) : null}
            {isPreviewableName(shown.name) ? <FilePreviewPanel storageKey={shown.key} fileName={shown.name} /> : null}
            <Button
                label={t('mobile.chat.share_or_save', 'Share or save…')}
                iconName="Share2"
                variant="secondary"
                loading={busy}
                onPress={() => share(versionDownloadPath(shown, saveAs), saveAs)}
            />
            <Section title={t('chat_sources.versions', '{count} versions', { count: versions.length })}>
                <VersionRows versions={versions} shown={shown.version} onShow={setPicked} />
            </Section>
        </ScrollView>
    );
}

const makeStyles = (theme: Theme) => ({
    content: { padding: theme.spacing.lg, paddingBottom: theme.spacing.xxxl, gap: theme.spacing.lg },
});
