/**
 * What belongs to one field of the fill-in form besides its value (the web's
 * documents/fill/FieldExtras.tsx): the final check's remark (use its wording,
 * keep mine, or "it is right"), what Bee proposed from a source (confirm or
 * skip), who filled it in or was asked, the notes on it, and, when people fill
 * it in together, "Ask a colleague" and "Add a note".
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles } from '@/core/theme/ThemeProvider';
import type { FieldNote, FillFinding, FillProposal } from '@/features/studioDocuments/api/fillReaders';
import { describeValue } from '@/features/studioDocuments/model/fill';
import type { FieldHint } from '@/features/studioDocuments/model/fillTeam';
import { Banner, Button, Text } from '@/shared/ui';

import { makeEditorStyles } from '../editorStyles';

export interface FieldExtrasProps {
    fieldKey: string;
    remark?: FillFinding;
    proposal?: FillProposal;
    hint?: FieldHint;
    notes: FieldNote[];
    nameOf: (id: string) => string;
    meId: string | null;
    readOnly: boolean;
    /** People fill it in together: a colleague can be asked, a note left. */
    together: boolean;
    canAsk: boolean;
    onAcceptRemark: (key: string) => void;
    onDismissRemark: (key: string) => void;
    onConfirmProposal: (key: string, value: unknown) => void;
    onSkipProposal: (key: string) => void;
    onAsk: (key: string) => void;
    onNote: (key: string) => void;
    onRemoveNote: (noteId: string) => void;
}

function Remark({ remark, readOnly, onAccept, onDismiss }: { remark: FillFinding; readOnly: boolean; onAccept: () => void; onDismiss: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    const title = remark.kind === 'rewrite' ? t('chat_templates.remark_rewrite', 'Suggested wording') : t('chat_templates.remark_doubt', 'Is this right?');
    const rewrite = remark.kind === 'rewrite' && remark.suggestion !== undefined;
    return (
        <Banner tone="info" icon="Sparkles">
            <Text variant="caption" weight="semibold">
                {title}
            </Text>
            <Text variant="caption">{remark.reason}</Text>
            {rewrite ? <Text variant="caption" tone="secondary">{`“${remark.suggestion}”`}</Text> : null}
            {readOnly ? null : (
                <View style={styles.actions}>
                    {rewrite ? <Button label={t('chat_templates.remark_use', 'Use this')} size="sm" variant="secondary" onPress={onAccept} /> : null}
                    <Button
                        label={rewrite ? t('chat_templates.remark_keep', 'Keep mine') : t('chat_templates.remark_right', 'It is right')}
                        size="sm"
                        variant="ghost"
                        onPress={onDismiss}
                    />
                </View>
            )}
        </Banner>
    );
}

function Proposal({ proposal, onConfirm, onSkip }: { proposal: FillProposal; onConfirm: () => void; onSkip: () => void }) {
    const t = useTranslation();
    const value = describeValue(proposal.value, t('doc_redesign.fill.yes', 'Yes'), t('doc_redesign.fill.no', 'No'));
    return (
        <Banner
            tone="success"
            icon="Sparkles"
            action={<Button label={t('doc_redesign.fill.confirm', 'Confirm')} size="sm" variant="secondary" onPress={onConfirm} />}
        >
            <Text variant="caption" weight="semibold">
                {t('doc_redesign.fill.proposed', 'Proposed')}
            </Text>
            <Text variant="caption">{value}</Text>
            <Button label={t('doc_redesign.fill.skip', 'Skip')} size="sm" variant="ghost" onPress={onSkip} />
        </Banner>
    );
}

export function NoteLine({ note, nameOf, canRemove, onRemove }: { note: FieldNote; nameOf: (id: string) => string; canRemove: boolean; onRemove: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    return (
        <View style={styles.actions}>
            <Text variant="caption" tone="secondary">{`${nameOf(note.userId)}: ${note.text}`}</Text>
            {canRemove ? <Button label={t('chat_templates.note_remove', 'Remove this note')} size="sm" variant="ghost" onPress={onRemove} /> : null}
        </View>
    );
}

export function FieldExtras(props: FieldExtrasProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    const { fieldKey: key, remark, proposal, hint, notes, readOnly } = props;
    return (
        <>
            {remark ? <Remark remark={remark} readOnly={readOnly} onAccept={() => props.onAcceptRemark(key)} onDismiss={() => props.onDismissRemark(key)} /> : null}
            {proposal ? <Proposal proposal={proposal} onConfirm={() => props.onConfirmProposal(key, proposal.value)} onSkip={() => props.onSkipProposal(key)} /> : null}
            {hint ? (
                <Text variant="caption" tone={hint.asked ? 'warning' : 'tertiary'}>
                    {hint.text}
                </Text>
            ) : null}
            {notes.map((note) => (
                <NoteLine key={note.id} note={note} nameOf={props.nameOf} canRemove={!readOnly && note.userId === props.meId} onRemove={() => props.onRemoveNote(note.id)} />
            ))}
            {props.together && !readOnly ? (
                <View style={styles.actions}>
                    {props.canAsk ? <Button label={t('chat_templates.field_ask', 'Ask a colleague')} iconName="AtSign" size="sm" variant="ghost" onPress={() => props.onAsk(key)} /> : null}
                    <Button label={t('chat_templates.field_note', 'Add a note')} iconName="StickyNote" size="sm" variant="ghost" onPress={() => props.onNote(key)} />
                </View>
            ) : null}
        </>
    );
}
