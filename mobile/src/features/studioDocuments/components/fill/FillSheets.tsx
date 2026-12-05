/**
 * The fill-in form's sheets: asking colleagues for fields (the web's
 * AskColleague), a note on a field or on the whole document, and "Let Bee
 * fill in from a source" (FillFromSource): a meeting or another document Bee
 * reads to propose values for the empty fields.
 */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import type { FillField, FillSourceKind } from '@/features/studioDocuments/api/fillReaders';
import { useSourceItems, type SourceProposals } from '@/features/studioDocuments/hooks/fillQueries';
import { isEmptyValue } from '@/features/studioDocuments/model/fill';
import type { Colleague } from '@/features/studioDocuments/model/fillTeam';
import { FormSheet } from '@/shared/patterns';
import { CheckRow, OptionRow, Segmented, Text, TextField } from '@/shared/ui';

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export interface AskSheetProps {
    fields: FillField[];
    values: Record<string, unknown>;
    colleagues: Colleague[];
    /** The field the person asked from; null from the form's own button. */
    preselect: string | null;
    onSend: (fields: string[], people: string[], message: string) => Promise<boolean>;
    onClose: () => void;
}

export function AskSheet({ fields, values, colleagues, preselect, onSend, onClose }: AskSheetProps) {
    const t = useTranslation();
    const open = fields.filter((f) => !f.calculate && isEmptyValue(values[f.key]));
    const [chosen, setChosen] = useState<string[]>(preselect ? [preselect] : []);
    const [people, setPeople] = useState<string[]>([]);
    const [message, setMessage] = useState('');
    const [sending, setSending] = useState(false);
    const send = async () => {
        setSending(true);
        const sent = await onSend(chosen, people, message);
        setSending(false);
        if (sent) onClose();
    };
    return (
        <FormSheet
            visible
            onClose={onClose}
            title={t('chat_templates.field_ask', 'Ask a colleague')}
            subtitle={t('doc_value_requests.ask_explained', 'They get a notification that opens this document, and the fields are marked as asked of them until they have a value.')}
            submitLabel={t('doc_value_requests.send', 'Send request')}
            onSubmit={() => void send()}
            submitting={sending}
            canSubmit={chosen.length > 0 && people.length > 0}
        >
            <Text variant="label" tone="tertiary">
                {t('doc_value_requests.who', 'Ask whom?')}
            </Text>
            {colleagues.length === 0 ? (
                <Text variant="caption" tone="secondary">
                    {t('doc_value_requests.no_colleagues', 'Nobody else may edit this project yet. Invite someone as an editor first.')}
                </Text>
            ) : (
                colleagues.map((c) => <CheckRow key={c.id} label={c.name} checked={people.includes(c.id)} onToggle={() => setPeople((p) => toggle(p, c.id))} />)
            )}
            <Text variant="label" tone="tertiary">
                {t('doc_value_requests.which_fields', 'Which fields?')}
            </Text>
            {open.map((f) => (
                <CheckRow key={f.key} label={f.label} checked={chosen.includes(f.key)} onToggle={() => setChosen((c) => toggle(c, f.key))} />
            ))}
            <TextField label={t('doc_value_requests.note_what', 'What should they know? (optional)')} value={message} onChangeText={setMessage} multiline />
        </FormSheet>
    );
}

export function NoteSheet({ forField, onSave, onClose }: { forField: boolean; onSave: (text: string) => Promise<boolean>; onClose: () => void }) {
    const t = useTranslation();
    const [text, setText] = useState('');
    const [saving, setSaving] = useState(false);
    const save = async () => {
        setSaving(true);
        const saved = await onSave(text.trim());
        setSaving(false);
        if (saved) onClose();
    };
    const label = forField
        ? t('chat_templates.note_placeholder', 'A note for your colleagues about this field')
        : t('chat_templates.note_document_placeholder', 'A note for your colleagues about this document');
    return (
        <FormSheet
            visible
            onClose={onClose}
            title={forField ? t('chat_templates.field_note', 'Add a note') : t('chat_templates.note_document', 'Note for everyone')}
            submitLabel={t('chat_templates.note_save', 'Add')}
            onSubmit={() => void save()}
            submitting={saving}
            canSubmit={text.trim().length > 0}
        >
            <TextField label={label} value={text} onChangeText={setText} multiline autoFocus />
        </FormSheet>
    );
}

export function SourceSheet({ documentId, proposals, onClose }: { documentId: string; proposals: SourceProposals; onClose: () => void }) {
    const t = useTranslation();
    const [kind, setKind] = useState<FillSourceKind>('meeting');
    const [chosen, setChosen] = useState<string | null>(null);
    const items = useSourceItems(kind, true, documentId);
    const read = () => {
        if (chosen) proposals.read.mutate({ kind, id: chosen }, { onSuccess: onClose });
    };
    const none = kind === 'meeting' ? t('doc_redesign.fill.no_meetings', 'There are no meetings you can open yet.') : t('doc_redesign.fill.no_documents', 'There are no other documents you can open yet.');
    return (
        <FormSheet
            visible
            onClose={onClose}
            title={t('doc_redesign.fill.title', 'Let Bee fill in from a source')}
            subtitle={t('doc_redesign.fill.description', 'Bee reads what you choose and proposes values for the empty fields. You confirm each one.')}
            submitLabel={t('doc_redesign.fill.read', 'Let Bee read it')}
            onSubmit={read}
            submitting={proposals.read.isPending}
            canSubmit={!!chosen}
            error={proposals.read.error}
        >
            <Segmented<FillSourceKind>
                options={[
                    { value: 'meeting', label: t('doc_redesign.fill.meeting', 'A meeting') },
                    { value: 'document', label: t('doc_redesign.fill.document', 'A document') },
                ]}
                value={kind}
                onChange={(next) => {
                    setKind(next);
                    setChosen(null);
                }}
                accessibilityLabel={t('doc_redesign.fill.kind', 'What Bee reads')}
                fullWidth
            />
            {items.isPending ? <Text tone="tertiary">{t('doc_redesign.fill.loading', 'Loading…')}</Text> : null}
            {items.data?.length === 0 ? <Text tone="secondary">{none}</Text> : null}
            {(items.data ?? []).map((item) => (
                <OptionRow
                    key={item.id}
                    label={item.name || t('doc_redesign.fill.untitled_meeting', 'Meeting without a title')}
                    selected={chosen === item.id}
                    onPress={() => setChosen(item.id)}
                />
            ))}
        </FormSheet>
    );
}
