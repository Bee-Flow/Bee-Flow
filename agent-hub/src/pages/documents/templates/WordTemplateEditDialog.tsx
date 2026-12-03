// "Edit" on a Word template: what it holds besides the file. Its name, the instructions Bee follows when it fills it
// in a chat, the knowledge bases it may search, and the fields found in the file (to change those, change the Word
// file). The file itself downloads from the row's menu.

import { useState } from 'react';
import Modal from '@/components/shared/Modal';
import KnowledgePanel from '@/components/knowledge/KnowledgePanel';
import { API_BASE } from '@/api/mutate';
import { useUpdateWordTemplate, useWordTemplate, type WordTemplate } from '@/api/queries/wordTemplates';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Skeleton } from '@/ui/Skeleton';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { FIELD, TextField } from '@/ui/fields';
import { NeutralTag } from '@/components/files/fileParts';
import { labelOfKey } from './wordFieldValues';

const LABEL = cx('font-medium text-[var(--ui-text)]', TEXT_SM);

function EditForm({ template, onClose }: { template: WordTemplate; onClose: () => void }) {
    const { t } = useTranslation();
    const [name, setName] = useState(template.name);
    const [instructions, setInstructions] = useState(template.instructions || '');
    const [kbIds, setKbIds] = useState<string[]>(template.knowledgeBaseIds || []);
    const update = useUpdateWordTemplate();
    const fields = template.fields ?? [];
    const save = () => update.mutate({ id: template.id, name: name.trim() || template.name, instructions, knowledgeBaseIds: kbIds }, { onSuccess: onClose });
    return (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }} data-testid="word-template-edit">
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('documents_templates.edit.name', 'Name')}</span>
                <TextField value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
            </label>
            <section className="flex flex-col gap-1.5">
                <h3 className={cx('m-0', LABEL)}>{t('documents_templates.edit.fields', 'Fields in this file')}</h3>
                {fields.length
                    ? <span className="flex flex-wrap gap-1.5">{fields.map((f) => <NeutralTag key={f.key} label={labelOfKey(f.key)} />)}</span>
                    : <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_XS)}>{t('documents_templates.edit.no_fields', 'No fields found yet. Add them in Word and upload the file again as a new template.')}</p>}
            </section>
            <label className="flex flex-col gap-1">
                <span className={LABEL}>{t('templates.custom_instructions', 'Custom Instructions')}</span>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{t('templates.custom_instructions_hint', 'Add extra context or rules for Bee when filling this template.')}</span>
                <textarea value={instructions} rows={4} onChange={(e) => setInstructions(e.target.value)} className={cx(FIELD, 'h-auto resize-y py-2')}
                    placeholder={t('templates.custom_instructions_placeholder', "e.g. 'Always use formal Dutch language', 'Company address is ...', 'Use metric units'")} />
            </label>
            <KnowledgePanel API_BASE={API_BASE} knowledgeBaseIds={kbIds} onKnowledgeBaseIdsChange={setKbIds} />
            {update.error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{update.error.message || t('documents_templates.edit.save_failed', 'Not saved. Try again.')}</p>}
            <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" onClick={onClose} disabled={update.isPending}>{t('ui_kit.cancel', 'Cancel')}</Button>
                <Button variant="primary" type="submit" busy={update.isPending}>{t('documents_templates.edit.save', 'Save')}</Button>
            </div>
        </form>
    );
}

export default function WordTemplateEditDialog({ template, onClose }: { template: WordTemplate | null; onClose: () => void }) {
    const { t } = useTranslation();
    // The list leaves out the instructions and knowledge bases: the template itself is read for them.
    const full = useWordTemplate(template?.id ?? null);
    return (
        <Modal open={!!template} onClose={onClose} size="lg" title={template ? t('documents_templates.edit.title', 'Edit “{name}”', { name: template.name }) : ''}>
            {full.data ? <EditForm key={full.data.id} template={full.data} onClose={onClose} /> : <Skeleton variant="rows" count={3} />}
        </Modal>
    );
}
