/**
 * A document made from a template as its fill-in form, wherever it is shown
 * (the web's DocumentFillPanel): in the document editor and under a chat
 * answer. It reads the document itself, so it shows what is stored now; a new
 * `revision` (a new tool result in a live turn) reads it again.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { useFillDocument } from '@/features/studioDocuments/hooks/fillQueries';
import { Text } from '@/shared/ui';

import { FillForm, type FillPlace } from './FillForm';

export interface FillPanelProps {
    documentId: string;
    revision?: number;
    place: FillPlace;
    onSynced?: () => void;
    onOpen?: () => void;
}

export function FillPanel({ documentId, revision = 0, place, onSynced, onOpen }: FillPanelProps) {
    const t = useTranslation();
    const query = useFillDocument(documentId, revision);
    if (query.isError && !query.data) {
        return (
            <Text variant="caption" tone="secondary">
                {t('chat_templates.form_load_failed', 'The form could not be loaded.')}
            </Text>
        );
    }
    if (!query.data) {
        return (
            <Text variant="caption" tone="tertiary">
                {t('chat_templates.form_loading', 'Loading the form…')}
            </Text>
        );
    }
    return <FillForm doc={query.data} place={place} onSynced={onSynced} onOpen={onOpen} />;
}
