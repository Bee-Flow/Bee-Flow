/**
 * One document made from a template as its fill-in form (the web's
 * TemplateFillForm), the same in the document editor and under a chat answer:
 * how far it is, the one thing to do next, what is open with colleagues (in a
 * project), "Let Bee fill in from a source" (in the editor), every field saved
 * as the person types, and "Check and finish".
 */

import React, { useState } from 'react';
import { View } from 'react-native';

import { useCurrentUser } from '@/core/auth/AuthProvider';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles } from '@/core/theme/ThemeProvider';
import type { FillDocument } from '@/features/studioDocuments/api/fillReaders';
import { useProjectPeople, useSourceProposals, useTeamActs, type SourceProposals } from '@/features/studioDocuments/hooks/fillQueries';
import { useFillForm, type FillForm as FillFormState } from '@/features/studioDocuments/hooks/useFillForm';
import { isEmptyValue } from '@/features/studioDocuments/model/fill';
import { colleaguesOf, fieldHints, guideStep, nameFor } from '@/features/studioDocuments/model/fillTeam';
import { Text } from '@/shared/ui';

import { FillAids } from './FillAids';
import { FillFieldRow } from './FillFieldRow';
import { FillFooter, FillGuideLine, FillHeader, TeamPart } from './FillParts';
import { FillPreviewSheet } from './FillPreviewSheet';
import { AskSheet, NoteSheet, SourceSheet } from './FillSheets';
import { makeEditorStyles } from '../editorStyles';

export type FillPlace = 'editor' | 'chat';

export interface FillFormProps {
    doc: FillDocument;
    place: FillPlace;
    /** Every answer of the server: the host keeps its own copy of the document in step. */
    onSynced?: () => void;
    /** Under a chat answer: open the document itself. */
    onOpen?: () => void;
}

/** Which sheet is open. `asking` null: asking from the form, no field chosen; `noting` '': a note on the whole document. */
interface Sheets {
    asking: string | null | false;
    noting: string | false;
    sheet: 'source' | 'preview' | null;
}
const CLOSED: Sheets = { asking: false, noting: false, sheet: null };

function useFillPeople(doc: FillDocument) {
    const t = useTranslation();
    const meId = useCurrentUser().id;
    const people = useProjectPeople(doc.projectId).data;
    return { meId, colleagues: colleaguesOf(people, meId), nameOf: (id: string) => nameFor(people, meId, id, t) };
}

interface SheetsProps {
    doc: FillDocument;
    form: FillFormState;
    open: Sheets;
    onClose: () => void;
    people: ReturnType<typeof useFillPeople>;
    acts: ReturnType<typeof useTeamActs>;
    proposals: SourceProposals;
}

function FillSheetsFor({ doc, form, open, onClose, people, acts, proposals }: SheetsProps) {
    const { asking, noting, sheet } = open;
    return (
        <>
            {asking !== false ? <AskSheet fields={doc.fields} values={form.values} colleagues={people.colleagues} preselect={asking} onSend={acts.ask} onClose={onClose} /> : null}
            {noting !== false ? <NoteSheet forField={noting !== ''} onSave={(text) => acts.addNote(noting, text)} onClose={onClose} /> : null}
            {sheet === 'source' ? <SourceSheet documentId={doc.id} proposals={proposals} onClose={onClose} /> : null}
            {sheet === 'preview' ? <FillPreviewSheet documentId={doc.id} onClose={onClose} /> : null}
        </>
    );
}

export function FillForm({ doc, place, onSynced, onOpen }: FillFormProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    const form = useFillForm(doc, onSynced);
    const people = useFillPeople(doc);
    const acts = useTeamActs(doc.id, form.setTeam);
    const proposals = useSourceProposals(doc.id);
    const [open, setOpen] = useState<Sheets>(CLOSED);
    const readOnly = !doc.editable;
    const { team, values, standing } = form;
    const hints = doc.projectId ? fieldHints({ requests: team.requests, filledBy: team.filledBy, meId: people.meId }, people.nameOf, t) : {};
    const remarks = new Map((team.review?.findings ?? []).map((f) => [f.key, f]));
    const missing = standing.missingRequired.map((m) => m.key);
    const step = guideStep({ editable: doc.editable, finished: standing.finished, missing, team, meId: people.meId, values, checkAhead: form.phase === 'check' });
    const confirm = (key: string, value: unknown) => {
        form.setFrom(key, value);
        proposals.drop(key);
    };
    const preview = doc.format === 'pdf' ? () => void form.flush().then(() => setOpen({ ...CLOSED, sheet: 'preview' })) : undefined;
    return (
        <View style={styles.block} testID="fill-form">
            <FillHeader form={form} name={place === 'chat' ? doc.name : undefined} />
            <FillGuideLine step={step} context={{ inProject: !!doc.projectId, withAssistant: place === 'chat' }} />
            {doc.projectId ? (
                <TeamPart
                    doc={doc}
                    team={team}
                    meId={people.meId}
                    nameOf={people.nameOf}
                    readOnly={readOnly}
                    onClose={(r) => void acts.closeRequest(r.id)}
                    onRemoveNote={(id) => void acts.removeNote(id)}
                    onAsk={() => setOpen({ ...CLOSED, asking: null })}
                    onNote={() => setOpen({ ...CLOSED, noting: '' })}
                />
            ) : null}
            <FillAids doc={doc} inEditor={place === 'editor'} form={form} proposals={proposals} onSource={() => setOpen({ ...CLOSED, sheet: 'source' })} />
            {doc.fields.map((f) => (
                <FillFieldRow
                    key={f.key}
                    field={f}
                    values={values}
                    epoch={form.epochs[f.key] ?? 0}
                    issue={form.issues[f.key]}
                    readOnly={readOnly}
                    onChange={form.onChange}
                    onSuggest={form.setFrom}
                    remark={remarks.get(f.key)}
                    proposal={proposals.valueOf(f.key)}
                    hint={hints[f.key]}
                    notes={team.notes.filter((n) => n.key === f.key)}
                    nameOf={people.nameOf}
                    meId={people.meId}
                    together={!!doc.projectId && !readOnly}
                    canAsk={isEmptyValue(values[f.key])}
                    onAcceptRemark={form.acceptRemark}
                    onDismissRemark={form.dismissRemark}
                    onConfirmProposal={confirm}
                    onSkipProposal={proposals.drop}
                    onAsk={(key) => setOpen({ ...CLOSED, asking: key })}
                    onNote={(key) => setOpen({ ...CLOSED, noting: key })}
                    onRemoveNote={(id) => void acts.removeNote(id)}
                />
            ))}
            {standing.issues.map((issue) => (
                <Text key={issue} variant="caption" tone="warning">
                    {issue}
                </Text>
            ))}
            <FillFooter form={form} readOnly={readOnly} onPreview={preview} onOpen={onOpen} />
            <FillSheetsFor doc={doc} form={form} open={open} onClose={() => setOpen(CLOSED)} people={people} acts={acts} proposals={proposals} />
        </View>
    );
}
