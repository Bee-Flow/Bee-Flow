/**
 * The document with what is filled in so far (GET /values/preview), to look
 * at while filling in; an empty field shows its label in brackets. The page
 * is only looked at: no script runs in it and no link leaves it.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { useTranslation } from '@/core/i18n';
import { useFillPreview } from '@/features/studioDocuments/hooks/fillQueries';
import { ErrorState, Sheet, Spinner, Text } from '@/shared/ui';

const styles = StyleSheet.create({ page: { height: 520 }, center: { padding: 24, alignItems: 'center' } });

/** Only the page itself: every navigation away from it is refused. */
const stayOnPage = ({ url }: { url: string }) => url === 'about:blank' || url.startsWith('data:');

export function FillPreviewSheet({ documentId, onClose }: { documentId: string; onClose: () => void }) {
    const t = useTranslation();
    const preview = useFillPreview(documentId, true);
    const gaps = preview.data?.gaps.length ?? 0;
    return (
        <Sheet visible onClose={onClose} title={t('chat_templates.preview_title', 'Preview')} scroll={false} tall>
            {preview.isPending ? (
                <View style={styles.center}>
                    <Spinner />
                </View>
            ) : preview.error ? (
                <ErrorState error={preview.error} onRetry={() => void preview.refetch()} />
            ) : (
                <>
                    {gaps ? (
                        <Text variant="caption" tone="secondary">
                            {t('mobile.studio_documents.fill.preview_gaps', 'Fields still empty show their name in brackets.')}
                        </Text>
                    ) : null}
                    <WebView
                        style={styles.page}
                        originWhitelist={['about:*']}
                        source={{ html: preview.data?.html ?? '' }}
                        javaScriptEnabled={false}
                        domStorageEnabled={false}
                        thirdPartyCookiesEnabled={false}
                        allowFileAccess={false}
                        setSupportMultipleWindows={false}
                        mixedContentMode="never"
                        onShouldStartLoadWithRequest={stayOnPage}
                        testID="fill-preview-page"
                    />
                </>
            )}
        </Sheet>
    );
}
