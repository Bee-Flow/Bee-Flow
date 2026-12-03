// Starting a new document, grouped by what it is for: Write (a page; a
// notebook, a page with sources and an assistant that reads them), Calculate
// (a spreadsheet), From a template (a blank customer document or a starter
// with fields filled in per customer, and a link to every template), Present
// (a presentation), and the reader's own templates. Started from the
// Templates tab it is "New template", and also imports a template file. In the Templates and Reusable sections views only what can be
// one there is offered: a page, notebook or spreadsheet is never a template, and a text block starts empty.

import { BookOpen, FileChartColumn, FilePenLine, FileText, FileUp, HandCoins, LayoutTemplate, Mail, Presentation, Receipt, Sheet, ShieldCheck, type LucideIcon } from 'lucide-react';
import React from 'react';
import Modal from '@/components/shared/Modal';
import { FileKindMark, type FileKind } from '@/components/files/fileParts';
import useTranslation, { readingLocale } from '@/hooks/useTranslation';
import { useStarters, type Starter } from '../documentQueries';

/** One of the reader's own templates, copied into a new document. */
export interface OwnTemplate { id: string; name: string; docType?: string }

export type NewChoice = { type: 'page' } | { type: 'notebook' } | { type: 'spreadsheet' } | { type: 'template'; template: OwnTemplate } | { type: 'designed'; starter: Starter | null } | { type: 'deck'; starter: Starter | null };

/** The library view the gallery was opened from. */
type GalleryView = 'document' | 'template' | 'section';

export interface StarterGalleryProps {
    open: boolean;
    busy: boolean;
    error: string | null;
    /** Offer a notebook: only to a reader the server lists notebooks for. */
    notebooks?: boolean;
    /** Offer a spreadsheet: only to a reader who may use spreadsheets. */
    spreadsheets?: boolean;
    /** The reader's own templates, offered in the documents view. */
    templates?: OwnTemplate[];
    /** Templates and reusable sections offer only what can be one (default: documents). */
    view?: GalleryView;
    onChoose: (choice: NewChoice) => void;
    onClose: () => void;
    /** "See all templates": the library's Templates tab. */
    onSeeTemplates?: () => void;
    /** Import a .bftemplate file as a new template (offered when making a template). */
    onImport?: () => void;
    /** Import a Word or PDF file as a new document (offered when making a document). */
    onImportFile?: () => void;
    /** "From a template": only the templates (the reader's own, the starters), no blank document of any kind. */
    templatesOnly?: boolean;
    /** A real Word, Excel, PowerPoint or PDF file, made with Bee in a chat (a project's "New document"). */
    onRealFile?: (kind: RealFileKind) => void;
}

export type RealFileKind = 'word' | 'excel' | 'powerpoint' | 'pdf';

const ICONS: Record<string, LucideIcon> = {
    import: FileUp, page: FileText, notebook: BookOpen, spreadsheet: Sheet, document: FilePenLine, presentation: Presentation,
    invoice: Receipt, quote: HandCoins, letter: Mail, report: FileChartColumn, security: ShieldCheck,
};

/** One icon per type; a starter or template of another type gets the template icon. */
function docTypeIcon(docType: string | undefined): LucideIcon {
    return (docType && ICONS[docType]) || LayoutTemplate;
}

const TILE = 'flex min-w-0 flex-col items-start gap-1 p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-left hover:border-[var(--accent-primary)] hover:bg-[var(--item-hover-bg)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]';

function Tile({ docType, title, hint, onClick, busy, testId, mark }: { docType: string | undefined; title: string; hint?: string; onClick: () => void; busy: boolean; testId?: string; mark?: React.ReactNode }) {
    return (
        <button type="button" className={TILE} disabled={busy} onClick={onClick} data-testid={testId}>
            <span className="text-[var(--accent-primary)]" aria-hidden="true">{mark ?? React.createElement(docTypeIcon(docType), { size: 20 })}</span>
            <strong className="max-w-full text-sm text-[var(--text-primary)] [overflow-wrap:anywhere]">{title}</strong>
            {hint && <span className="max-w-full text-xs text-[var(--text-tertiary)] [overflow-wrap:anywhere]">{hint}</span>}
        </button>
    );
}

function Group({ id, title, hint, link, children }: { id: string; title: string; hint?: string; link?: React.ReactNode; children: React.ReactNode }) {
    return (
        <section aria-labelledby={id}>
            <div className="mb-1 flex items-baseline justify-between gap-3">
                <h3 id={id} className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
                {link}
            </div>
            {hint && <p className="text-xs mb-2 text-[var(--text-tertiary)]">{hint}</p>}
            <div className="grid sm:grid-cols-2 gap-3 mt-2">{children}</div>
        </section>
    );
}

type Translate = ReturnType<typeof useTranslation>['t'];

/** "3 fields to fill in"; nothing for a starter without fields. */
function fieldsHint(starter: Starter, t: Translate): string | undefined {
    const count = starter.settings?.contract?.parameters?.length || 0;
    if (!count) return undefined;
    return count === 1 ? t('doc_gallery.fields_one', '1 field to fill in') : t('doc_gallery.fields', '{count} fields to fill in', { count });
}

interface GroupProps { props: StarterGalleryProps; t: Translate }

function WriteGroups({ props, t }: GroupProps) {
    const { busy, onChoose, notebooks = false, spreadsheets = false } = props;
    return (
        <>
            <Group id="doc-gallery-write" title={t('doc_gallery.group_write', 'Write')}>
                <Tile docType="page" title={t('documents.new.page', 'Page')} hint={t('doc_gallery.page_hint', 'Write freely, on your own or together in real time. Prints in the house style.')} busy={busy} onClick={() => onChoose({ type: 'page' })} testId="documents-new-page" />
                {notebooks && (
                    <Tile docType="notebook" title={t('documents.notebook.new', 'Notebook')} hint={t('documents.notebook.new_hint', 'Add files, websites and notes as sources; Bee answers from them and helps you write.')} busy={busy} onClick={() => onChoose({ type: 'notebook' })} testId="documents-new-notebook" />
                )}
            </Group>
            {spreadsheets && (
                <Group id="doc-gallery-calculate" title={t('doc_gallery.group_calculate', 'Calculate')}>
                    <Tile docType="spreadsheet" title={t('documents.sheet.new', 'Spreadsheet')} hint={t('doc_gallery.sheet_hint', 'Rows, columns and formulas like =SUM(A1:A9). Apps and automations can read it.')} busy={busy} onClick={() => onChoose({ type: 'spreadsheet' })} testId="documents-new-spreadsheet" />
                </Group>
            )}
        </>
    );
}

function CustomerGroup({ props, t, starters }: GroupProps & { starters: ReturnType<typeof useStarters> }) {
    const { busy, onChoose, onSeeTemplates } = props;
    const list = (starters.data || []).filter((s) => s.docType !== 'presentation');
    const link = onSeeTemplates
        ? <button type="button" className="text-xs underline text-[var(--text-secondary)] hover:text-[var(--text-primary)]" onClick={onSeeTemplates} data-testid="documents-see-templates">{t('doc_redesign.gallery.see_all', 'See all templates')}</button>
        : undefined;
    return (
        <Group id="doc-gallery-customers" title={t('doc_redesign.gallery.from_template', 'From a template')} link={link}>
            {!props.templatesOnly && <Tile docType="document" title={t('doc_gallery.blank_customer', 'Blank customer document')} hint={t('doc_gallery.customer_hint', 'A laid-out document such as a quote or letter, with fields you fill in per customer.')} busy={busy} onClick={() => onChoose({ type: 'designed', starter: null })} testId="documents-new-designed" />}
            {list.map((s) => <Tile key={s.id} docType={s.docType} title={s.name} hint={fieldsHint(s, t)} busy={busy} onClick={() => onChoose({ type: 'designed', starter: s })} />)}
            {starters.isPending && <p className="text-xs text-[var(--text-tertiary)]" role="status">{t('documents.new.loading', 'Loading templates…')}</p>}
            {starters.isError && <p className="text-xs text-[var(--error)]" role="alert">{t('documents.new.load_failed', 'The templates could not be loaded.')}</p>}
        </Group>
    );
}

function PresentGroup({ props, t, starters }: GroupProps & { starters: ReturnType<typeof useStarters> }) {
    const { busy, onChoose } = props;
    const decks = (starters.data || []).filter((s) => s.docType === 'presentation');
    return (
        <Group id="doc-gallery-present" title={t('doc_gallery.group_present', 'Present')} hint={t('documents.new.presentations_hint', 'Slides in the house style: an outline you type, viewed here and downloaded as PowerPoint or PDF.')}>
            {!props.templatesOnly && <Tile docType="presentation" title={t('documents.new.blank_deck', 'Blank presentation')} busy={busy} onClick={() => onChoose({ type: 'deck', starter: null })} testId="documents-new-presentation" />}
            {decks.map((s) => <Tile key={s.id} docType="presentation" title={s.name} hint={fieldsHint(s, t)} busy={busy} onClick={() => onChoose({ type: 'deck', starter: s })} />)}
        </Group>
    );
}

function OwnTemplatesGroup({ props, t }: GroupProps) {
    const { busy, onChoose, templates = [] } = props;
    return (
        <Group id="doc-gallery-own" title={t('documents.new.own_templates', 'Your templates')}>
            {templates.map((tpl) => (
                <Tile key={tpl.id} docType={tpl.docType} title={tpl.name} busy={busy} onClick={() => onChoose({ type: 'template', template: tpl })} testId={`documents-new-template-${tpl.id}`} />
            ))}
        </Group>
    );
}

/** A text block starts empty: a quote or an invoice is a whole document, not a piece to reuse in one. */
function BlankTextBlock({ props, t }: GroupProps) {
    return (
        <Group id="doc-gallery-text-block" title={t('documents_library.text_block.group', 'Start empty')}>
            <Tile docType="page" title={t('documents_library.text_block.blank', 'Empty text block')} hint={t('documents_library.text_block.hint', 'A piece you use again in documents and templates, such as a clause or a signature.')} busy={props.busy} onClick={() => props.onChoose({ type: 'designed', starter: null })} testId="documents-new-designed" />
        </Group>
    );
}

const REAL_FILES: ReadonlyArray<{ kind: RealFileKind; mark: FileKind; label: string; fallback: string }> = [
    { kind: 'word', mark: 'word', label: 'documents_overview.family.word', fallback: 'Word' },
    { kind: 'excel', mark: 'spreadsheet', label: 'documents_overview.family.excel', fallback: 'Excel' },
    { kind: 'powerpoint', mark: 'presentation', label: 'documents_overview.family.powerpoint', fallback: 'PowerPoint' },
    { kind: 'pdf', mark: 'pdf', label: 'documents_overview.family.pdf', fallback: 'PDF' },
];

/** A real file, made with Bee in a chat: the same four as Documents' "New". */
function RealFileGroup({ props, t }: GroupProps) {
    const pick = props.onRealFile;
    if (!pick) return null;
    return (
        <Group id="doc-gallery-real-file" title={t('documents_overview.new.with_bee', 'Make it with Bee, in a chat')}>
            {REAL_FILES.map(({ kind, mark, label, fallback }) => (
                <Tile key={kind} docType={undefined} mark={<FileKindMark kind={mark} inked />} title={t(label, fallback)} busy={props.busy} onClick={() => pick(kind)} testId={`documents-new-file-${kind}`} />
            ))}
        </Group>
    );
}

/** A new document's blank kinds, and a Word or PDF file turned into one. */
function BlankGroups({ props, t }: GroupProps) {
    return (
        <>
            <RealFileGroup props={props} t={t} />
            <WriteGroups props={props} t={t} />
            {props.onImportFile && (
                <Group id="doc-gallery-import-file" title={t('doc_redesign.gallery.import_group', 'From a file')}>
                    <Tile docType="import" title={t('documents_library.import.menu', 'Import a Word or PDF file')} hint={t('documents_library.import.hint', 'Its text becomes a page you can edit. You can also drop the file on the list.')} busy={props.busy} onClick={props.onImportFile} testId="documents-gallery-import-file" />
                </Group>
            )}
        </>
    );
}

/** Why the Templates view offers fewer types. */
function viewNote(view: GalleryView, t: Translate): string | null {
    if (view === 'template') return t('doc_gallery.only_in_documents', 'Pages, notebooks and spreadsheets are made in Documents.');
    return null;
}

function viewTitle(view: GalleryView, t: Translate, templatesOnly = false): string {
    if (templatesOnly) return t('documents_overview.new.template', 'From a template');
    if (view === 'document') return t('documents.new_button', 'New document');
    return view === 'template' ? t('doc_redesign.templates.new', 'New template') : t('doc_redesign.gallery.new_text_block', 'New text block');
}

export default function StarterGallery(props: StarterGalleryProps) {
    const { open, busy, error, onClose, view = 'document', templates = [], templatesOnly = false } = props;
    const { t, locale: preferred, strings } = useTranslation();
    const starters = useStarters(readingLocale(preferred, strings, ['documents.new.title']) || 'en', open);
    const note = viewNote(view, t);
    return (
        <Modal open={open} onClose={onClose} title={viewTitle(view, t, templatesOnly)} size="lg" disableEscapeClose={busy}>
            <div className="space-y-5" data-testid="document-gallery">
                {error && <p role="alert" className="text-[12px] text-[var(--error)]">{error}</p>}
                {note && <p className="text-xs text-[var(--text-secondary)]" data-testid="document-gallery-note">{note}</p>}
                {view === 'section' && <BlankTextBlock props={props} t={t} />}
                {props.onImport && (
                    <Group id="doc-gallery-import" title={t('doc_redesign.gallery.import_group', 'From a file')}>
                        <Tile docType="import" title={t('doc_redesign.library.import', 'Import a template file')} hint={t('doc_template_file.import_hint', 'Import a .bftemplate file as a new template')} busy={busy} onClick={props.onImport} testId="documents-gallery-import" />
                    </Group>
                )}
                {view === 'document' && !templatesOnly && <BlankGroups props={props} t={t} />}
                {/* The person's own templates (and the ones shared with them) come before the built-in ones: they are what they came for. */}
                {view === 'document' && templates.length > 0 && <OwnTemplatesGroup props={props} t={t} />}
                {view !== 'section' && <CustomerGroup props={props} t={t} starters={starters} />}
                {view !== 'section' && <PresentGroup props={props} t={t} starters={starters} />}
            </div>
        </Modal>
    );
}
