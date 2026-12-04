// A template on the right, read-only, in the file panel's frame, the same as a document in Documents: a designed
// template as the server composes its pages or slides (DocumentPreview), a Word template its own pages (the chat's file
// panel), a built-in page its own body on a plain sheet, a built-in deck in words. Under the bar where it lives, and one
// action, "Make a document"; editing the template itself is in the menu.

import { useCallback, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import useSideFileState from '@/AgentHub/useSideFileState';
import { PanelFrame } from '@/components/chat/sideFile/PicturePanel';
import SideFilePanel from '@/components/chat/sideFile/SideFilePanel';
import { FileKindMark } from '@/components/files/fileParts';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { Menu, type MenuItem } from '@/ui/Menu';
import DocumentPreview from '../overview/DocumentPreview';
import { kindOfFamily } from '../overview/families';
import { libraryItem } from '../overview/overviewItems';
import type { TemplateMenu } from './templateMenu';
import { withStyle } from '../library/thumbnailData';
import { builtinOutline, FAMILY_OF_OUTPUT, starterPaperHtml, starterSlideHtml, type TemplateItem } from './templateOutputs';
import { Drawn } from '../library/DocThumbnail';
import { storedWordFile } from './TemplatePicture';
import type { TemplateActs } from './useTemplateUse';

const noop = () => undefined;

/** The name the panel shows a template under: a Word template by its file, so the panel reads it as a Word file. */
const panelName = (item: TemplateItem): string => (item.source === 'word' ? item.template.fileName || `${item.name}.docx` : item.name);

/** Which template is open on the right, in the frame of the chat's own file panel. */
export function useTemplateViewer() {
    const side = useSideFileState(noop);
    const [viewed, setViewed] = useState<TemplateItem | null>(null);
    const { open: openSide } = side;
    const open = useCallback((item: TemplateItem) => {
        setViewed(item);
        openSide({ name: panelName(item), version: null });
    }, [openSide]);
    return { side, viewed: side.file && viewed ? viewed : null, open };
}

export type TemplateViewer = ReturnType<typeof useTemplateViewer>;

/** Where it lives, the one action, and the menu. */
function Toolbar({ item, line, busy, menu, onMake }: { item: TemplateItem; line: string; busy: boolean; menu: MenuItem[]; onMake: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--ui-border)] px-4 py-2" data-testid="template-panel-toolbar">
            <span className={cx('min-w-0 flex-1 truncate text-[var(--ui-text-muted)]', TEXT_SM)} title={line} data-testid="template-panel-line">{line}</span>
            <Button size="sm" variant="primary" icon={FilePlus2} onClick={onMake} disabled={busy} data-testid="template-make"
                title={t('documents_templates.make_hint', 'Makes your own document from it, in Documents. The template stays as it is.')}>
                {t('documents_templates.make', 'Make a document')}
            </Button>
            {menu.length > 0 && <Menu items={menu} label={t('documents_templates.actions', 'More actions for {name}', { name: item.name })} />}
        </div>
    );
}

/** In the panel the plain sheet fits the room it has. */
const PANEL_PAPER = 'body{width:auto;max-width:794px;min-height:0;margin:0 auto}';

/**
 * A built-in template: a page on a plain sheet or a deck's cover slide, its fields as their labels (a deck's other
 * slides in words), and what goes in; it takes the reader's house style once a document is made from it.
 */
function BuiltinOutline({ item }: { item: Extract<TemplateItem, { source: 'builtin' }> }) {
    const { t } = useTranslation();
    const { fields, slides } = builtinOutline(item.starter);
    const page = starterPaperHtml(item.starter);
    const slide = starterSlideHtml(item.starter);
    const words = (
        <div className={cx('flex flex-col items-center gap-2 p-6 text-center text-[var(--ui-text-muted)]', page ? 'shrink-0 border-t border-[var(--ui-border)]' : 'min-h-0 flex-1 justify-center', TEXT_SM)} data-testid="builtin-outline">
            {!page && !slide && <FileKindMark kind={kindOfFamily(FAMILY_OF_OUTPUT[item.output])} inked />}
            <p className="m-0 max-w-sm">{t('documents_templates.builtin.look', 'It takes your house style once you make a document from it.')}</p>
            {slides.length > 0 && <p className="m-0 max-w-sm text-[var(--ui-text)]">{t('documents_templates.builtin.slides', 'Slides: {titles}', { titles: slides.join(', ') })}</p>}
            {fields.length > 0 && <p className="m-0 max-w-sm text-[var(--ui-text)]">{t('documents_templates.builtin.asks', 'What goes in: {fields}', { fields: fields.join(', ') })}</p>}
        </div>
    );
    if (slide) {
        return (
            <>
                {/* A deck: its cover slide, its fields as their labels, the slides after it in words. */}
                <span className="relative block aspect-video w-full shrink-0 bg-[var(--bg-secondary)]" data-testid="builtin-slide">
                    <Drawn thumb={{ kind: 'deck', html: slide }} title={item.name} />
                </span>
                {words}
            </>
        );
    }
    if (!page) return words;
    return (
        <>
            <iframe title={item.name} srcDoc={withStyle(page, PANEL_PAPER)} sandbox="" className="min-h-0 w-full flex-1 border-0 bg-[var(--bg-secondary)]" />
            {words}
        </>
    );
}

function NoPicture() {
    const { t } = useTranslation();
    return <p className={cx('m-0 flex flex-1 items-center justify-center p-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)} role="status">{t('documents_templates.no_preview', 'There is no preview of this template.')}</p>;
}

/** A Word template as the chat's file panel reads a file: one card, its own stored .docx. */
function wordMessages(name: string, stored: string): unknown[] {
    return [{ role: 'assistant', files: [{ name, source: 'office_edit', officeOf: { name, version: 1, storageKey: stored } }] }];
}

export interface TemplatePanelProps {
    viewer: TemplateViewer;
    item: TemplateItem;
    line: string;
    menu: TemplateMenu;
    acts: TemplateActs;
    /** The page's markup with its gaps as their labels. */
    page: (html: string) => string;
    fullScreen: boolean;
}

export default function TemplatePanel({ viewer, item, line, menu, acts, page, fullScreen }: TemplatePanelProps) {
    const toolbar = <Toolbar item={item} line={line} busy={acts.busy} menu={menu(item, { withMake: false })} onMake={() => acts.make(item)} />;
    const stored = storedWordFile(item);
    if (stored) return <SideFilePanel state={viewer.side} messages={wordMessages(panelName(item), stored)} conversationId={null} readOnly toolbar={toolbar} fullScreen={fullScreen} />;
    let body = <NoPicture />;
    if (item.source === 'library') body = <DocumentPreview item={libraryItem(item.row)} page={page} />;
    else if (item.source === 'builtin') body = <BuiltinOutline item={item} />;
    return (
        <PanelFrame state={viewer.side} name={item.name} kind={kindOfFamily(FAMILY_OF_OUTPUT[item.output])} versions={[]} shown={null} toolbar={toolbar} fullScreen={fullScreen}>
            {body}
        </PanelFrame>
    );
}
