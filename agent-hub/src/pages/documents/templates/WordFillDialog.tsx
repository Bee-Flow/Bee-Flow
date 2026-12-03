// "Use" on a Word template: its fields as a form, then the filled-in .docx (the template's own file, its layout kept).
// The file is offered as a download and with "Ask Bee", which opens a regular chat with the file attached: there it
// is version 1 of a file of that conversation, so Bee changes it further in place.

import { Download, MessageSquare, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import Modal from '@/components/shared/Modal';
import { askBeeWithFiles } from '@/components/chat/composerHandoff';
import { FileKindMark } from '@/components/files/fileParts';
import { useFillWordTemplate, type FilledWordFile, type WordTemplate } from '@/api/queries/wordTemplates';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import WordFieldInputs from './WordFieldInputs';
import { initialWordValues, wordValuesToSend, type WordValues } from './wordFieldValues';

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A filled-in file with an address for its bytes, made once and let go when the result leaves the screen. */
type ShownFile = FilledWordFile & { href: string };

/** Lets go of the file's address when the result is replaced or the dialog unmounts. */
function useReleaseOnChange(file: ShownFile | null): void {
    useEffect(() => (file ? () => URL.revokeObjectURL(file.href) : undefined), [file]);
}

function FilledResult({ file, onAgain, onAsked }: { file: ShownFile; onAgain: () => void; onAsked: () => void }) {
    const { t } = useTranslation();
    const ask = () => {
        askBeeWithFiles([new File([file.blob], file.fileName, { type: DOCX_TYPE })]);
        onAsked();
    };
    return (
        <div className="flex flex-col gap-4" data-testid="word-fill-result">
            <div className="flex items-center gap-3 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-3">
                <FileKindMark kind="word" />
                <div className="min-w-0 flex-1">
                    <p className={cx('m-0 truncate font-medium text-[var(--ui-text)]', TEXT_MD)} title={file.fileName}>{file.fileName}</p>
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('documents_templates.fill.done', 'Your Word file is ready')}</p>
                </div>
            </div>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('documents_templates.fill.done_hint', 'Download it, or ask Bee: that opens a regular chat with this file, where Bee can change it further.')}
            </p>
            <div className="flex flex-wrap gap-2">
                <a href={file.href} download={file.fileName} data-testid="word-fill-download"
                    className={cx('inline-flex h-[var(--ui-height-control)] items-center gap-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-primary)] px-3 font-medium text-[var(--ui-on-primary)] pointer-coarse:h-[var(--ui-height-control-touch)]', TEXT_MD, FOCUS_RING)}>
                    <Download aria-hidden="true" className="size-4" />{t('documents_templates.fill.download', 'Download')}
                </a>
                <Button icon={MessageSquare} onClick={ask} data-testid="word-fill-ask-bee">{t('documents_templates.fill.ask_bee', 'Ask Bee')}</Button>
                <Button variant="ghost" icon={RotateCcw} onClick={onAgain}>{t('documents_templates.fill.again', 'Fill in another')}</Button>
            </div>
        </div>
    );
}

function FillForm({ template, onClose, onFilled }: { template: WordTemplate; onClose: () => void; onFilled: (file: FilledWordFile) => void }) {
    const { t } = useTranslation();
    const fields = template.fields ?? [];
    const [values, setValues] = useState<WordValues>(() => initialWordValues(fields));
    const fill = useFillWordTemplate();
    const make = () => fill.mutate({ template, values: wordValuesToSend(fields, values) }, { onSuccess: onFilled });
    return (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); make(); }} data-testid="word-fill-form">
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('documents_templates.fill.lede', 'Makes a Word file. Its own layout stays exactly as it is.')}</p>
            {fields.length
                ? <WordFieldInputs fields={fields} values={values} onChange={(key, value) => setValues((was) => ({ ...was, [key]: value }))} />
                : <p className={cx('m-0', TEXT_SM)}>{t('documents_templates.fill.no_fields', 'This template has no fields yet, so the file comes out as it is.')}</p>}
            {fill.error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{fill.error.message || t('documents_templates.fill.failed', 'The Word file could not be made.')}</p>}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
                <Button variant="secondary" onClick={onClose} disabled={fill.isPending}>{t('ui_kit.cancel', 'Cancel')}</Button>
                <Button variant="primary" type="submit" busy={fill.isPending} data-testid="word-fill-make">{t('documents_templates.fill.make', 'Make the Word file')}</Button>
            </div>
        </form>
    );
}

export default function WordFillDialog({ template, onClose }: { template: WordTemplate | null; onClose: () => void }) {
    const { t } = useTranslation();
    const [filled, setFilled] = useState<ShownFile | null>(null);
    const [round, setRound] = useState(0);
    useReleaseOnChange(filled);
    const close = () => { setFilled(null); onClose(); };
    return (
        <Modal open={!!template} onClose={close} size="lg" title={template ? t('documents_templates.fill.title', 'Fill in “{name}”', { name: template.name }) : ''}>
            {template && (filled
                ? <FilledResult file={filled} onAsked={close} onAgain={() => { setFilled(null); setRound((n) => n + 1); }} />
                : <FillForm key={`${template.id}-${round}`} template={template} onClose={close} onFilled={(file) => setFilled({ ...file, href: URL.createObjectURL(file.blob) })} />)}
        </Modal>
    );
}
