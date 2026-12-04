/**
 * The fill-in form's frame: the header (how far it is, whether it is saved),
 * the sentence that says what to do next, what is open with colleagues, and
 * the footer with the one button ("Check and finish") and the preview.
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles } from '@/core/theme/ThemeProvider';
import { isOpenRequest, type FillDocument, type FillTeam, type ValueRequest } from '@/features/studioDocuments/api/fillReaders';
import type { FillForm } from '@/features/studioDocuments/hooks/useFillForm';
import { guideText, guideTone, type GuideContext } from '@/features/studioDocuments/model/fillGuide';
import type { GuideStep } from '@/features/studioDocuments/model/fillTeam';
import { Badge, Banner, Button, ProgressBar, Text } from '@/shared/ui';

import { NoteLine } from './FieldExtras';
import { makeEditorStyles } from '../editorStyles';

/** `name`: under a chat answer the form says which document it is; the editor shows that already. */
export function FillHeader({ form, name }: { form: FillForm; name?: string }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    const { standing, status } = form;
    const progress = t('chat_templates.card_progress', '{filled} of {total} fields filled in', { filled: standing.filled, total: standing.total });
    const saving =
        status === 'saving'
            ? t('chat_templates.form_saving', 'Saving…')
            : status === 'saved'
              ? t('chat_templates.form_saved', 'Saved')
              : status === 'error'
                ? t('chat_templates.form_save_failed', 'Not saved. Check your connection and change the field again.')
                : '';
    return (
        <View style={styles.block}>
            {name ? <Text weight="semibold">{name}</Text> : null}
            <View style={styles.actions}>
                <Text variant="caption" tone="secondary" testID="fill-progress">
                    {progress}
                </Text>
                {standing.finished ? <Badge label={t('chat_templates.form_finished', 'Finished')} tone="success" /> : null}
            </View>
            <ProgressBar fraction={standing.total ? standing.filled / standing.total : 0} label={progress} />
            {saving ? (
                <Text variant="caption" tone={status === 'error' ? 'error' : 'tertiary'}>
                    {saving}
                </Text>
            ) : null}
        </View>
    );
}

export function FillGuideLine({ step, context }: { step: GuideStep; context: GuideContext }) {
    const t = useTranslation();
    return <Banner tone={guideTone(step)}>{guideText(step, context, t)}</Banner>;
}

interface TeamPartProps {
    doc: FillDocument;
    team: FillTeam;
    meId: string | null;
    nameOf: (id: string) => string;
    readOnly: boolean;
    onClose: (r: ValueRequest) => void;
    onRemoveNote: (noteId: string) => void;
    onAsk: () => void;
    onNote: () => void;
}

/** What colleagues were asked (and what they ask of the reader), the notes for everyone, and the two things to do with them. */
export function TeamPart({ doc, team, meId, nameOf, readOnly, onClose, onRemoveNote, onAsk, onNote }: TeamPartProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    const labelOf = (key: string) => doc.fields.find((f) => f.key === key)?.label || key;
    const open = team.requests.filter(isOpenRequest);
    const notes = team.notes.filter((n) => !n.key);
    return (
        <View style={styles.card}>
            <Text variant="label" weight="semibold" tone="tertiary">
                {t('chat_templates.team_title', 'With your colleagues')}
            </Text>
            {open.map((r) => {
                const fields = r.fields.map(labelOf).join(', ');
                const line =
                    r.assigneeId === meId
                        ? t('doc_value_requests.asked_you', '{person} asks you: {fields}', { person: nameOf(r.requestedBy), fields })
                        : t('doc_value_requests.waiting_for', 'Waiting for {person}: {fields}', { person: nameOf(r.assigneeId), fields });
                return (
                    <View key={r.id} style={styles.actions}>
                        <Text variant="caption">{line}</Text>
                        {readOnly ? null : <Button label={t('doc_value_requests.close', 'Close this request')} size="sm" variant="ghost" onPress={() => onClose(r)} />}
                    </View>
                );
            })}
            {notes.map((note) => (
                <NoteLine key={note.id} note={note} nameOf={nameOf} canRemove={!readOnly && note.userId === meId} onRemove={() => onRemoveNote(note.id)} />
            ))}
            {readOnly ? null : (
                <View style={styles.actions}>
                    <Button label={t('chat_templates.field_ask', 'Ask a colleague')} iconName="AtSign" size="sm" variant="secondary" onPress={onAsk} />
                    <Button label={t('chat_templates.note_document', 'Note for everyone')} iconName="StickyNote" size="sm" variant="secondary" onPress={onNote} />
                </View>
            )}
        </View>
    );
}

function FooterAlerts({ form }: { form: FillForm }) {
    const t = useTranslation();
    const { refusedFor, check } = form;
    return (
        <>
            {refusedFor?.length ? (
                <Text variant="caption" tone="warning">
                    {t('chat_templates.form_done_missing', 'Still needed before it is done: {fields}', { fields: refusedFor.join(', ') })}
                </Text>
            ) : null}
            {check.error !== null ? (
                <Text variant="caption" tone="warning">
                    {`${t('chat_templates.form_check_failed', 'Bee could not check it now.')} ${t('chat_templates.form_check_failed_next', 'You can finish without the check.')}`}
                </Text>
            ) : null}
        </>
    );
}

/** "Check and finish", "Try again" after a failed check, and "Check again" once it was checked. */
function CheckButtons({ form }: { form: FillForm }) {
    const t = useTranslation();
    const { phase, check } = form;
    const label =
        phase === 'finish' ? t('chat_templates.form_finish', 'Finish') : check.busy ? t('chat_templates.form_checking', 'Checking…') : t('chat_templates.form_check_finish', 'Check and finish');
    const checked = !!form.team.review && (phase === 'finish' || phase === 'done');
    return (
        <>
            {phase !== 'done' ? <Button label={label} iconName="CheckCircle2" loading={check.busy} onPress={() => void form.onDone()} /> : null}
            {check.error !== null ? (
                <Button label={t('chat_templates.form_check_retry', 'Try again')} variant="ghost" disabled={check.busy} onPress={() => void form.runCheck()} />
            ) : null}
            {checked ? <Button label={t('chat_templates.form_check_again', 'Check again')} variant="ghost" disabled={check.busy} onPress={() => void form.runCheck()} /> : null}
        </>
    );
}

/** The one button: what is missing, else the final check once, else finished; and the preview. */
export function FillFooter({ form, readOnly, onPreview, onOpen }: { form: FillForm; readOnly: boolean; onPreview?: () => void; onOpen?: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    return (
        <View style={styles.block}>
            <FooterAlerts form={form} />
            <View style={styles.actions}>
                {readOnly ? null : <CheckButtons form={form} />}
                {onPreview ? <Button label={t('chat_templates.preview_title', 'Preview')} iconName="Eye" variant="secondary" onPress={onPreview} /> : null}
                {onOpen ? <Button label={t('chat_templates.card_open_short', 'Open')} iconName="FileText" variant="ghost" onPress={onOpen} /> : null}
            </View>
        </View>
    );
}
