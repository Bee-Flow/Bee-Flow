/**
 * The picture of a file version. The phone has no PDF engine of its own (and
 * no browser engine inside a privacy product), so the server's PDF rendition is
 * fetched on the app's session and handed to the phone's own viewer. While the
 * server is still making it the panel says so; where no converter exists it
 * says that in plain words and the file itself stays one tap away.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { shareLocalFile } from '@/core/api/shareFile';
import { useTranslation } from '@/core/i18n';
import { useChatFilePdf } from '@/features/chat/hooks/fileHooks';
import { Button, Card, Spinner, Text, useToast } from '@/shared/ui';

export function FilePreviewPanel({ storageKey, fileName }: { storageKey: string; fileName: string }) {
    const t = useTranslation();
    const { toast } = useToast();
    const pdf = useChatFilePdf(storageKey, fileName);
    const answer = pdf.data;
    const pdfName = `${fileName.replace(/\.[a-z0-9]{1,5}$/i, '')}.pdf`;

    if (pdf.isError) {
        return (
            <Card>
                <View style={styles.body}>
                    <Text variant="body">{t('chat_file_viewer.failed', 'The preview could not be made.')}</Text>
                    <Text variant="caption" tone="tertiary">{describeError(pdf.error).message}</Text>
                    <Button label={t('chat_file_viewer.try_again', 'Try again')} size="sm" variant="secondary" onPress={() => void pdf.refetch()} />
                </View>
            </Card>
        );
    }
    if (answer?.kind === 'unavailable') {
        return (
            <Card>
                <Text variant="body">{t('mobile.chat.file_no_preview', 'No preview for this file here. You can still share or save the file itself.')}</Text>
            </Card>
        );
    }
    if (answer?.kind === 'ready') {
        const open = () => void shareLocalFile(answer.uri, pdfName, 'application/pdf').catch((err: unknown) => toast(describeError(err).message, 'error'));
        return (
            <Card>
                <View style={styles.body}>
                    <Text variant="body">{t('mobile.chat.file_preview_ready', 'The preview is ready as a PDF.')}</Text>
                    <Button label={t('mobile.chat.file_open_pdf', 'Open the preview')} iconName="FileText" onPress={open} />
                </View>
            </Card>
        );
    }
    return (
        <Card>
            <View style={styles.waiting}>
                <Spinner />
                <Text variant="body" tone="secondary">
                    {answer?.kind === 'waiting' ? t('chat_file_viewer.still_loading', 'Still preparing…') : t('chat_file_viewer.loading', 'Preparing the preview…')}
                </Text>
            </View>
        </Card>
    );
}

const styles = StyleSheet.create({
    body: { gap: 8 },
    waiting: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
