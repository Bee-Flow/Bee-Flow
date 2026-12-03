// "New": upload a file (kept as the file it is), start from a template (the Bee Flow kinds are there too: a text, a
// sheet), or start a real file: Word, Excel, PowerPoint or PDF, made with Bee in the regular chat (./newFile.ts), and
// a notebook where notebooks are open to this person.
import { useRef, useState } from 'react';
import { ChevronDown, LayoutTemplate, Plus, Upload, type LucideIcon } from 'lucide-react';
import { FileKindMark, type FileKind } from '@/components/files/fileParts';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

export type NewAction = 'upload' | 'template' | 'word' | 'excel' | 'powerpoint' | 'pdf' | 'notebook';

export interface NewMenuProps {
    notebooks: boolean;
    busy?: boolean;
    onChoose: (action: NewAction) => void;
}

const BIG = cx('flex w-full items-start gap-3 rounded-[var(--ui-radius-md)] px-3 py-2.5 text-left enabled:hover:bg-[var(--ui-bg-subtle)] focus-visible:bg-[var(--ui-bg-subtle)] focus-visible:outline-none disabled:opacity-50');
const SMALL = cx('inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] px-2 text-[var(--ui-text)] enabled:hover:bg-[var(--ui-bg-subtle)] disabled:opacity-50 pointer-coarse:min-h-11', TEXT_SM, FOCUS_RING);

function BigItem({ icon: Icon, title, hint, onClick, disabled, testId }: { icon: LucideIcon; title: string; hint: string; onClick: () => void; disabled?: boolean; testId: string }) {
    return (
        <button type="button" role="menuitem" className={BIG} onClick={onClick} disabled={disabled} data-testid={testId}>
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" />
            <span className="flex min-w-0 flex-col">
                <span className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{title}</span>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{hint}</span>
            </span>
        </button>
    );
}

export default function NewMenu({ notebooks, busy = false, onChoose }: NewMenuProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const anchorRef = useRef<HTMLButtonElement | null>(null);
    const choose = (action: NewAction) => { anchorRef.current?.focus(); setOpen(false); onChoose(action); };
    const empty: Array<{ action: NewAction; label: string; kind: FileKind }> = [
        { action: 'word', label: t('documents_overview.family.word', 'Word'), kind: 'word' },
        { action: 'excel', label: t('documents_overview.family.excel', 'Excel'), kind: 'spreadsheet' },
        { action: 'powerpoint', label: t('documents_overview.family.powerpoint', 'PowerPoint'), kind: 'presentation' },
        { action: 'pdf', label: t('documents_overview.family.pdf', 'PDF'), kind: 'pdf' },
        ...(notebooks ? [{ action: 'notebook' as const, label: t('documents_overview.new.notebook', 'Notebook'), kind: 'notebook' as const }] : []),
    ];
    return (
        <>
            <Button ref={anchorRef} variant="primary" size="sm" icon={Plus} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((was) => !was)} busy={busy} data-testid="documents-new">
                {t('documents_overview.new.button', 'New')}
                <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
            </Button>
            <AnchoredMenu open={open} onClose={() => setOpen(false)} anchorRef={anchorRef} align="right" width={360} role="menu"
                aria-label={t('documents_overview.new.button', 'New')} data-testid="documents-new-menu"
                className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-1.5 shadow-[var(--ui-shadow-float)]">
                <BigItem icon={Upload} title={t('documents_overview.new.upload', 'Upload a file')} testId="documents-new-upload" disabled={busy}
                    hint={t('documents_overview.new.upload_hint_keep', 'Word, Excel, PowerPoint, PDF or a picture. It stays exactly the file you had.')}
                    onClick={() => choose('upload')} />
                <BigItem icon={LayoutTemplate} title={t('documents_overview.new.template', 'From a template')} testId="documents-new-template" disabled={busy}
                    hint={t('documents_overview.new.template_hint', 'A quote, invoice, letter or one of your office’s templates.')}
                    onClick={() => choose('template')} />
                <div className="mx-1.5 my-1.5 border-t border-[var(--ui-border)]" role="separator" />
                <p className={cx('m-0 px-2 pb-1.5 text-[var(--ui-text-muted)]', TEXT_XS)}>{t('documents_overview.new.with_bee', 'Make it with Bee, in a chat')}</p>
                <div className="grid grid-cols-3 gap-1.5 px-1 pb-1" role="group" aria-label={t('documents_overview.new.with_bee', 'Make it with Bee, in a chat')}>
                    {empty.map(({ action, label, kind }) => (
                        <button key={action} type="button" role="menuitem" className={SMALL} disabled={busy} onClick={() => choose(action)} data-testid={`documents-new-${action}`}>
                            <FileKindMark kind={kind} small inked />{label}
                        </button>
                    ))}
                </div>
            </AnchoredMenu>
        </>
    );
}
