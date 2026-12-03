// "New": upload a file (kept as the file it is), start from a template (the Bee Flow kinds are there too: a text, a
// sheet), a new folder, in a project an existing document moved in, or start a real file: Word, Excel, PowerPoint or
// PDF, made with Bee in the regular chat (./newFile.ts), and a notebook where notebooks are open to this person. One
// line per item, as in any file app's New menu. The arrow keys move through every item, the row of empty files too
// (left and right as it reads).
import { useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, FolderInput, FolderPlus, LayoutTemplate, Plus, Upload, type LucideIcon } from 'lucide-react';
import { FileKindMark, type FileKind } from '@/components/files/fileParts';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

export type NewAction = 'upload' | 'template' | 'folder' | 'existing' | 'existing-notebook' | 'word' | 'excel' | 'powerpoint' | 'pdf' | 'notebook';

export interface NewMenuProps {
    notebooks: boolean;
    /** Offer "New folder" (where the place has folders of this kind). */
    folders?: boolean;
    /** Offer "Add an existing document" (a project: moves one of the reader's own in). */
    existing?: boolean;
    /** Offer "Move a notebook here" (a project where notebooks are open to the reader). */
    existingNotebook?: boolean;
    busy?: boolean;
    onChoose: (action: NewAction) => void;
}

const ITEM = cx('flex min-h-9 w-full items-center gap-3 rounded-[var(--ui-radius-md)] px-3 text-left text-[var(--ui-text)] enabled:hover:bg-[var(--ui-bg-subtle)] focus-visible:bg-[var(--ui-bg-subtle)] focus-visible:outline-none disabled:opacity-50 pointer-coarse:min-h-11', TEXT_MD);
const SMALL = cx('inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] px-2 text-[var(--ui-text)] enabled:hover:bg-[var(--ui-bg-subtle)] disabled:opacity-50 pointer-coarse:min-h-11', TEXT_SM, FOCUS_RING);

function Item({ icon: Icon, label, onClick, disabled, testId }: { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean; testId: string }) {
    return (
        <button type="button" role="menuitem" className={ITEM} onClick={onClick} disabled={disabled} data-testid={testId}>
            <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-muted)]" />
            {label}
        </button>
    );
}

/**
 * ArrowRight and ArrowLeft move through the menu's items in reading order, so the row of empty files is walked as it
 * reads (the menu itself moves up and down, Home and End).
 */
export function moveInMenu(e: KeyboardEvent<HTMLElement>): void {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    items[(at + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]?.focus();
}

export default function NewMenu({ notebooks, folders = false, existing = false, existingNotebook = false, busy = false, onChoose }: NewMenuProps) {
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
                aria-label={t('documents_overview.new.button', 'New')} data-testid="documents-new-menu" onKeyDown={moveInMenu}
                className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-1.5 shadow-[var(--ui-shadow-float)]">
                <Item icon={Upload} label={t('documents_overview.new.upload', 'Upload a file')} testId="documents-new-upload" disabled={busy} onClick={() => choose('upload')} />
                <Item icon={LayoutTemplate} label={t('documents_overview.new.template', 'From a template')} testId="documents-new-template" disabled={busy} onClick={() => choose('template')} />
                {existing && <Item icon={FolderInput} label={t('documents_overview.new.existing', 'Add an existing document')} testId="documents-new-existing" disabled={busy} onClick={() => choose('existing')} />}
                {existingNotebook && <Item icon={FolderInput} label={t('project_frame.move.existing_notebook', 'Move a notebook here')} testId="documents-new-existing-notebook" disabled={busy} onClick={() => choose('existing-notebook')} />}
                {folders && <Item icon={FolderPlus} label={t('doc_redesign.library.new_folder', 'New folder')} testId="documents-new-folder" disabled={busy} onClick={() => choose('folder')} />}
                <div className="mx-1.5 my-1.5 border-t border-[var(--ui-border)]" role="separator" />
                <p className={cx('m-0 px-2 pb-1.5 text-[var(--ui-text-muted)]', TEXT_XS)}>{t('documents_overview.new.empty', 'Start empty')}</p>
                <div className="grid grid-cols-3 gap-1.5 px-1 pb-1" role="group" aria-label={t('documents_overview.new.empty', 'Start empty')}>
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
