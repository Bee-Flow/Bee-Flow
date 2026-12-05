/**
 * Bee's help above the fields of a fill-in form: reading a meeting or a
 * document for values (in the editor), what it proposed with "Confirm all",
 * and taking every suggestion of the template at once.
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles } from '@/core/theme/ThemeProvider';
import type { FillDocument } from '@/features/studioDocuments/api/fillReaders';
import type { SourceProposals } from '@/features/studioDocuments/hooks/fillQueries';
import type { FillForm } from '@/features/studioDocuments/hooks/useFillForm';
import { openSuggestions } from '@/features/studioDocuments/model/fill';
import { Button, Text } from '@/shared/ui';

import { makeEditorStyles } from '../editorStyles';

function ProposalsBar({ proposals, onConfirmAll }: { proposals: SourceProposals; onConfirmAll: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    if (!proposals.result) return null;
    const { name } = proposals.result.source;
    const count = proposals.open.length;
    const words = count
        ? t('doc_redesign.fill.found', 'Bee proposes {count} values from "{name}". Check each one, then confirm it.', { count, name })
        : t('doc_redesign.fill.none_found', 'Bee found no values for the empty fields in "{name}".', { name });
    return (
        <View style={styles.block}>
            <Text variant="caption">{words}</Text>
            <View style={styles.actions}>
                {count ? <Button label={t('doc_redesign.fill.confirm_all', 'Confirm all')} size="sm" onPress={onConfirmAll} /> : null}
                <Button label={t('doc_redesign.fill.discard', 'Discard the proposals')} size="sm" variant="ghost" onPress={proposals.clear} />
            </View>
        </View>
    );
}

export interface FillAidsProps {
    doc: FillDocument;
    inEditor: boolean;
    form: FillForm;
    proposals: SourceProposals;
    onSource: () => void;
}

export function FillAids({ doc, inEditor, form, proposals, onSource }: FillAidsProps) {
    const t = useTranslation();
    const readOnly = !doc.editable;
    const suggestions = readOnly ? [] : openSuggestions(doc, form.values);
    const confirmAll = () => {
        for (const proposal of proposals.open) form.setFrom(proposal.key, proposal.value);
        proposals.clear();
    };
    return (
        <>
            {inEditor && !readOnly && !form.standing.finished ? (
                <Button label={t('doc_redesign.fill.button', 'Let Bee fill in from a source')} iconName="Sparkles" variant="secondary" onPress={onSource} />
            ) : null}
            <ProposalsBar proposals={proposals} onConfirmAll={confirmAll} />
            {suggestions.length > 1 ? (
                <Button
                    label={t('chat_templates.form_accept_all', 'Accept all {count} suggestions', { count: suggestions.length })}
                    size="sm"
                    variant="ghost"
                    onPress={() => {
                        for (const f of suggestions) form.setFrom(f.key, f.suggestion);
                    }}
                />
            ) : null}
        </>
    );
}
