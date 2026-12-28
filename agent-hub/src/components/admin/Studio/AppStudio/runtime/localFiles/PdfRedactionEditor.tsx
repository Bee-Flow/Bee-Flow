import { useState } from 'react';
import { ArrowRight, Check, CheckCircle2, FileSearch, Pencil, ShieldCheck } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { NodeProps } from '../components/appNode.types';
import type { FileItem, Region, Sheet } from './types';
import { Control, DownloadControl } from './controls';
import { failureText, issueText } from './messages';
import { useFileQueue } from './useFileQueue';
import { stageLabel } from './FileRow';
import PagePreview, { type View } from './PagePreview';
import PageDetails from './PageDetails';
import PreviewTools from './PreviewTools';

interface EditorProps extends NodeProps {
    item: FileItem;
    index: number;
    jump: (index: number) => void;
}

function NoPreview({ item }: { item?: FileItem }) {
    const { t } = useTranslation();
    function reason() {
        if (!item) return t('studio_files.no_selection', 'Select a PDF to review its pages.');
        if (item.error) return issueText(t, item.error);
        if (item.stage === 'collected') return t('studio_files.waiting', 'Process the selected PDF to start reviewing.');
        return stageLabel(t, item.stage) + (item.stage === 'processing' ? ' · ' + item.progress + '%' : '');
    }
    return <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center text-sm text-[var(--text-secondary)]" role="status">
        <FileSearch size={22} />
        {item && <bdi className="max-w-full truncate text-sm font-medium">{item.file.name}</bdi>}
        {reason()}
    </div>;
}

function Notice({ page, drawing }: { page: Sheet; drawing?: View }) {
    const { t } = useTranslation();
    function instruction() {
        if (page.ocr === 'unavailable') return issueText(t, 'ocr');
        if (page.ocr === 'empty') return t('studio_files.empty_scan', 'No text recognized. Check the image manually.');
        if (page.scan && page.ocr === 'none') return t('studio_files.skipped_scan', 'Image content detected. Text recognition is off.');
        if (page.ocr === 'read') return t('studio_files.found_scan', 'Text recognized locally. Check the image for omissions.');
        return t('studio_files.verify', 'Check the page for missed or unnecessary regions.');
    }
    return <div className="bfa-pdf_redaction_editor__notice flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-xs text-[var(--text-secondary)]">
        <span className="font-medium text-[var(--text-primary)]">{t('studio_files.regions', 'Regions · {count}', { count: page.regions.length })}</span>
        <span>{instruction()}</span>
        {page.mixedContact && <span role="alert">
            {t('studio_files.mixed_contact', 'Contact details and dimensions share a line. Check both and draw a mask if needed.')}
        </span>}
        {page.codesUnavailable && <span role="alert">
            {t('studio_files.codes_unavailable', 'Barcode detection is unavailable. Check codes and retry before exporting.')}
        </span>}
        {page.regions.some(r => r.kind === 'cover') && <span>
            {t('studio_files.covered', 'Existing redaction and rectangle annotations stay covered. Check that the copy keeps the details you need.')}
        </span>}
        {drawing === 'regions' && <span>{t('studio_files.draw', 'Drag to mark an area. Select a mark to remove it.')}</span>}
        {drawing === 'swipe' && <span>{t('studio_files.draw_compare', 'Drag to mask an area on the copy. Turn off Draw mask to pan by touch.')}</span>}
    </div>;
}

function initialView(raw: unknown): View {
    return raw === 'copy' || raw === 'swipe' || raw === 'original' ? raw : 'regions';
}

function ReviewActions({ node, item, index, jump, loaded }: EditorProps & { loaded: boolean }) {
    const { queue, state, active, notify } = useFileQueue(node);
    const { t } = useTranslation();
    const [error, setError] = useState('');
    const complete = item.stage === 'approved';
    const next = queue.nextReady();
    const page = item.pages[index];
    const canFinish = item.pages.some(p => p.regions.length) || item.pages.some((p, i) => i !== index && !p.approved);
    function approve() {
        try {
            const remaining = queue.approvePage(item, index);
            setError('');
            notify();
            if (remaining >= 0) jump(remaining);
        } catch (e) { setError(failureText(t, e)); }
    }
    if (!active) return null;
    return <div className="bfa-pdf_redaction_editor__actions flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-default)] p-3">
        {complete ? <>
            <span className="flex items-center gap-1 text-xs font-medium"><CheckCircle2 size={16} />{t('studio_files.approved', 'Approved')}</span>
            <Control onClick={() => { queue.reopen(item); notify(); }}><Pencil size={14} />{t('studio_files.reopen', 'Edit again')}</Control>
            {node.props?.allowDownload !== false && <DownloadControl only={item} queue={queue} />}
            {next >= 0 && <Control onClick={() => queue.select(next)}>{t('studio_files.next_file', 'Next file')}<ArrowRight size={14} /></Control>}
        </> : <>
            <span className="min-w-32 flex-1 text-xs text-[var(--text-secondary)]">
                {!canFinish ? t('studio_files.needs_mark', 'Mark at least one region before exporting a copy.')
                    : t('studio_files.loss', 'The copy is an image PDF. Searchable text, annotations and forms are removed.')}
            </span>
            <Control intent="primary" disabled={!loaded || page.approved || !canFinish} onClick={approve}>
                {page.approved ? <Check size={16} /> : <ShieldCheck size={16} />}
                {page.approved ? t('studio_files.checked', 'Page approved') : t('studio_files.approve', 'Approve page')}
            </Control>
        </>}
        {error && <span role="alert" className="text-xs">{error}</span>}
    </div>;
}

function useReviewView(initial: unknown) {
    const [view, setView] = useState<View>(() => initialView(initial));
    const [drawingInCompare, setDrawingInCompare] = useState(false);
    const [copyPainted, setCopyPainted] = useState<boolean>();
    const [zoom, setZoom] = useState(0);
    const [loaded, setLoaded] = useState(false);

    const showsCopy = view === 'copy' || view === 'swipe';
    const ready = loaded && (!showsCopy || copyPainted === true);
    const copyFailed = showsCopy && copyPainted === false;
    const drawing = view === 'regions' || (view === 'swipe' && drawingInCompare) ? view : undefined;
    function changeView(next: View) {
        if (view === next) return;
        setDrawingInCompare(false);
        if (!showsCopy) setCopyPainted(undefined);
        setView(next);
    }
    function showEdit() {
        if (view !== 'swipe') changeView('regions');
    }
    return {
        view, changeView, showEdit, drawing, drawingInCompare, zoom, setZoom, loaded, setLoaded,
        ready, copyFailed, setCopyPainted, toggleDrawing: () => setDrawingInCompare(on => !on),
    };
}

function ReviewPage(props: EditorProps) {
    const { node, item, index } = props;
    const { state, active, queue, notify } = useFileQueue(node);
    const viewport = useReviewView(node.props?.view);
    const [error, setError] = useState('');
    const { t } = useTranslation();
    const sheet = item.pages[index];
    const editable = viewport.ready && active && item.stage !== 'approved';
    const templates = editable && node.props?.allowTemplates !== false;
    function change(next: Region[]) {
        try {
            queue.edit(item, index, next);
            viewport.showEdit();
            setError('');
            notify();
        } catch (e) { setError(failureText(t, e)); }
    }
    function apply() {
        try {
            const added = queue.apply(item, state.template.map(box => ({ ...box, page: index + 1 })));
            if (added) {
                viewport.showEdit();
                notify();
            }
            setError('');
            return added;
        } catch (e) { setError(failureText(t, e)); return 0; }
    }
    const edit = editable ? change : undefined;
    const { view, changeView, drawingInCompare, toggleDrawing, zoom, setZoom, loaded, setLoaded, copyFailed, setCopyPainted } = viewport;
    return <>
        <PreviewTools {...props} {...{ view, zoom, setZoom, edit, drawingInCompare, toggleDrawing }} setView={changeView} />
        <PagePreview file={item.file} drawingDetection={item.plan.drawingDetection} loaded={setLoaded} onCopyPaint={setCopyPainted} {...{ sheet, index, view, zoom, edit, drawingInCompare }} />
        {copyFailed && <span role="alert" className="px-3 text-xs">{issueText(t, 'render')}</span>}
        {error && <span className="px-3 text-xs" role="alert">{error}</span>}
        <Notice page={sheet} drawing={editable ? viewport.drawing : undefined} />
        {loaded && <PageDetails sheet={sheet} edit={edit} showText={node.props?.showText !== false}
            template={state.template} save={templates ? () => queue.saveTemplate(sheet.regions) : undefined} apply={templates ? apply : undefined} />}
        <ReviewActions {...props} loaded={viewport.ready} />
    </>;
}

function ReviewDocument({ node, item }: NodeProps & { item: FileItem }) {
    const [index, jump] = useState(() => Math.max(0, item.pages.findIndex(p => !p.approved)));
    return <ReviewPage key={index} {...{ node, item, index, jump }} />;
}

export default function PdfRedactionEditor({ node }: NodeProps) {
    const { state } = useFileQueue(node);
    const item = state.selected;
    return <section className="bfa-pdf_redaction_editor__root min-w-0 overflow-hidden rounded-[var(--app-radius,10px)] border border-[var(--border-default)] bg-[var(--bg-primary)] text-[var(--text-primary)]">
        {item?.pages.length ? <ReviewDocument key={String(node.props?.workspace || 'files') + '/' + item.id} node={node} item={item} /> : <NoPreview item={item} />}
    </section>;
}
