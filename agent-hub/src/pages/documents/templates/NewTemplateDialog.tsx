// "New template": first what it should make. A PDF starts a designed template and a PowerPoint a deck template, as
// before (made, then opened in their editor); a Word file is an upload of a .docx with fields, with a link to how
// fields are written.

import { ChevronRight, FileUp, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import Modal from '@/components/shared/Modal';
import { FileKindMark, type FileKind } from '@/components/files/fileParts';
import { useUploadWordTemplate, type WordTemplate } from '@/api/queries/wordTemplates';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Checkbox } from '@/ui/fields';
import type { TemplateOutput } from './templateOutputs';
import { useFieldExamples } from './WordFieldsHelp';

const GLYPH: Record<TemplateOutput, FileKind> = { pdf: 'pdf', word: 'word', pptx: 'presentation' };

function Choice({ output, title, hint, onClick, expanded }: { output: TemplateOutput; title: string; hint: string; onClick: () => void; expanded?: boolean }) {
    return (
        <button type="button" onClick={onClick} aria-expanded={expanded} data-testid={`new-template-${output}`}
            className={cx('flex w-full items-start gap-3 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3 text-left hover:bg-[var(--ui-bg-subtle)]', FOCUS_RING)}>
            <FileKindMark kind={GLYPH[output]} />
            <span className="min-w-0 flex-1">
                <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{title}</span>
                <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{hint}</span>
            </span>
            <ChevronRight aria-hidden="true" className={cx('mt-0.5 size-4 shrink-0 text-[var(--ui-text-subtle)] transition-transform', expanded && 'rotate-90')} />
        </button>
    );
}

function WordUpload({ onUploaded, onHelp }: { onUploaded: (template: WordTemplate) => void; onHelp: () => void }) {
    const { t } = useTranslation();
    const input = useRef<HTMLInputElement>(null);
    const findId = useId();
    const [findFields, setFindFields] = useState(true);
    const [wrongType, setWrongType] = useState(false);
    const upload = useUploadWordTemplate();
    const pick = (file: File | undefined) => {
        if (!file) return;
        if (!file.name.toLowerCase().endsWith('.docx')) { setWrongType(true); return; }
        setWrongType(false);
        upload.mutate({ file, findFields }, { onSuccess: onUploaded });
    };
    const problem = wrongType ? t('documents_templates.new.only_docx', 'Choose a Word file (.docx).')
        : upload.error ? upload.error.message || t('documents_templates.new.upload_failed', 'The file could not be uploaded.') : null;
    return (
        <div className="ml-10 flex flex-col gap-3 pb-1" data-testid="new-template-word-upload">
            <input ref={input} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden"
                data-testid="new-template-word-input" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
            <div className="flex flex-wrap items-center gap-3">
                <Button variant="primary" icon={FileUp} busy={upload.isPending} onClick={() => input.current?.click()}>
                    {upload.isPending ? t('documents_templates.new.uploading', 'Uploading…') : t('documents_templates.new.word_pick', 'Choose a .docx')}
                </Button>
                <button type="button" onClick={onHelp} className={cx('underline text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', TEXT_SM, FOCUS_RING)} data-testid="new-template-word-help">
                    {t('documents_templates.new.word_help', 'How do I write fields?')}
                </button>
            </div>
            <label htmlFor={findId} className={cx('flex items-center gap-2 text-[var(--ui-text)]', TEXT_SM)}>
                <Checkbox id={findId} checked={findFields} onChange={(e) => setFindFields(e.target.checked)} />
                {t('documents_templates.new.word_find', 'Let Bee look for fields in the text as well')}
            </label>
            {problem && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{problem}</p>}
        </div>
    );
}

export interface NewTemplateDialogProps {
    open: boolean;
    onClose: () => void;
    /** Which outputs may be made here (a Word template only where Word templates are on). */
    canAdd: Record<TemplateOutput, boolean>;
    /** Open the dialog with this choice unfolded (an empty group's "Upload a Word file"). */
    initial?: TemplateOutput | null;
    onStart: (output: 'pdf' | 'pptx') => void;
    onUploaded: (template: WordTemplate) => void;
    onHelp: () => void;
    busy?: boolean;
}

export default function NewTemplateDialog({ open, onClose, canAdd, initial = null, onStart, onUploaded, onHelp, busy = false }: NewTemplateDialogProps) {
    const { t } = useTranslation();
    const ex = useFieldExamples();
    const [wordOpen, setWordOpen] = useState(initial === 'word');
    return (
        <Modal open={open} onClose={onClose} size="md" title={t('documents_templates.new', 'New template')} disableEscapeClose={busy}
            headerActions={<IconButton icon={X} label={t('common.close', 'Close')} onClick={onClose} disabled={busy} />}>
            <div className="flex flex-col gap-3" data-testid="new-template-dialog">
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('documents_templates.new.intro', 'What should the template make?')}</p>
                {canAdd.pdf && <Choice output="pdf" title={t('documents_templates.new.pdf_title', 'A PDF')} onClick={() => onStart('pdf')}
                    hint={t('documents_templates.new.pdf_hint', 'A laid-out document such as a quote or a letter, in your house style. You put the fields in with the editor.')} />}
                {canAdd.word && (
                    <>
                        <Choice output="word" title={t('documents_templates.new.word_title', 'A Word file')} expanded={wordOpen} onClick={() => setWordOpen((was) => !was)}
                            hint={t('documents_templates.new.word_hint', 'Upload a .docx in which you typed fields such as {example}. Your own layout stays exactly as it is.', { example: ex.short })} />
                        {wordOpen && <WordUpload onUploaded={onUploaded} onHelp={onHelp} />}
                    </>
                )}
                {canAdd.pptx && <Choice output="pptx" title={t('documents_templates.new.pptx_title', 'A PowerPoint')} onClick={() => onStart('pptx')}
                    hint={t('documents_templates.new.pptx_hint', 'Slides in your house style with fields, downloaded as PowerPoint.')} />}
            </div>
        </Modal>
    );
}
