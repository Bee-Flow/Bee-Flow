/**
 * "Fill in & preview" of a document (not a template): the fill-in form, which
 * saves through its own routes, then the section choices and "Validate &
 * preview" when the document has conditional sections, and the PDF.
 *
 * Every answer of the form's routes reads the document again, so the editor's
 * copy (its settings and revision) stays in step with what the form saved and
 * the next write from another tab neither conflicts nor puts old values back.
 */

import { useQueryClient } from '@tanstack/react-query';
import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles } from '@/core/theme/ThemeProvider';
import { Button } from '@/shared/ui';

import { makeEditorStyles } from './editorStyles';
import { FillPanel } from './fill/FillPanel';
import type { PreviewTabProps } from './PreviewTab';
import { SectionChoice, type Choice } from './SectionChoice';
import { TabFrame } from './TabFrame';
import { ValidationCard } from './ValidationCard';
import { studioDocumentKeys } from '../api/keys';
import { useValidateStudioDocument } from '../hooks/mutations';
import { useSettingsDraft } from '../hooks/useSettingsDraft';
import { nestValues } from '../model/contract';
import { overridesPatch, sampleValuesOf, sectionOverridesOf } from '../model/patches';

export function FillTab({ doc, write, onOpenPdf, exporting }: PreviewTabProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    const queryClient = useQueryClient();
    const draft = useSettingsDraft({ sectionOverrides: sectionOverridesOf(doc) }, write, overridesPatch);
    const validate = useValidateStudioDocument(doc.id);
    const synced = () => void queryClient.invalidateQueries({ queryKey: studioDocumentKeys.detail(doc.id) });
    const values = sampleValuesOf(doc);
    const { sectionOverrides } = draft.draft;
    const run = async () => {
        if (draft.dirty && !(await draft.save())) return;
        validate.mutate({ values, overrides: sectionOverrides });
    };
    const sections = doc.contract.sections;
    return (
        <TabFrame editable={doc.editable} save={sections.length ? { dirty: draft.dirty, saving: draft.saving, error: draft.error ?? validate.error, onSave: () => void draft.save() } : undefined}>
            <FillPanel documentId={doc.id} place="editor" onSynced={synced} />
            {sections.map((s) => (
                <SectionChoice
                    key={s.id}
                    section={s}
                    values={nestValues(values)}
                    choice={(sectionOverrides[s.id] as Choice | undefined) ?? 'automatic'}
                    onChange={(c) => draft.setDraft((d) => ({ ...d, sectionOverrides: { ...d.sectionOverrides, [s.id]: c } }))}
                />
            ))}
            <View style={styles.block}>
                {sections.length ? (
                    <Button label={t('mobile.studio_documents.values.validate', 'Validate & preview')} iconName="ListChecks" variant="secondary" loading={validate.isPending} onPress={() => void run()} />
                ) : null}
                {validate.data ? <ValidationCard result={validate.data} /> : null}
                <Button label={t('documents.download_pdf', 'Download PDF')} iconName="Download" loading={exporting} onPress={onOpenPdf} />
            </View>
        </TabFrame>
    );
}
