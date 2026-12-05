/**
 * A Bee Flow sheet on the phone, read-only: the page editor cannot load one
 * (its cells live in a sheet, not in a text). It downloads as an Excel
 * workbook with its formulas, and Bee changes it in a chat with the sheet
 * beside it; its grid is edited on the web.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { QueryScreen } from '@/shared/patterns';
import { Banner, Button, ObjectHeader, Section } from '@/shared/ui';

import { useStudioDocument } from '../hooks/queries';
import { useRowActs } from '../hooks/useRowActs';

export function SpreadsheetScreen({ documentId }: { documentId: string }) {
    const t = useTranslation();
    const query = useStudioDocument(documentId);
    const acts = useRowActs();
    const doc = query.data ?? undefined;
    return (
        <QueryScreen
            query={{ ...query, data: doc, error: query.error ?? new Error(t('documents.not_found', 'Document not found.')) }}
            header={(loaded) => (
                <ObjectHeader
                    kind="document"
                    icon="FileSpreadsheet"
                    title={loaded?.name ?? ''}
                    status={t('documents_overview.kind.sheet', 'Bee Flow sheet')}
                    backLabel={t('documents.back', 'Back to Documents')}
                    primary={
                        loaded ? (
                            <Button label={t('documents_overview.menu.download_excel', 'Download as Excel')} iconName="Download" size="sm" onPress={() => acts.download(loaded)} />
                        ) : undefined
                    }
                />
            )}
        >
            {(loaded) => (
                <Section>
                    <Banner tone="info">{t('mobile.studio_documents.sheet_on_web', 'Its cells are edited on the web. Here you can download it, or ask Bee to change it.')}</Banner>
                    <Button
                        label={t('project_chat_hints.ask_ai', 'Ask Bee about this')}
                        iconName="Sparkles"
                        variant="secondary"
                        onPress={() => acts.askBee(loaded)}
                    />
                </Section>
            )}
        </QueryScreen>
    );
}
