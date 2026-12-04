// A template's picture on its card, the way the Documents grid draws a document: a designed template its first page
// or slide (DocThumbnail), a Word template its first page through the same previews a file's card asks (FileTile; a
// template on a server without object storage has none), a built-in page its own body on a plain sheet, its fields as
// their labels (starterPaperHtml), a built-in deck its cover slide, its fields as their labels (starterSlideHtml).

import { FileKindMark } from '@/components/files/fileParts';
import DocThumbnail, { Drawn } from '../library/DocThumbnail';
import { docTypeLook } from '../library/docTypeLook';
import FileTile from '../overview/FileTile';
import { kindOfFamily } from '../overview/families';
import { FAMILY_OF_OUTPUT, starterPaperHtml, starterSlideHtml, type TemplateItem } from './templateOutputs';

/** Where a Word template's .docx is stored, when the file previews can read it (not a server-local file). */
export function storedWordFile(item: TemplateItem): string | null {
    if (item.source !== 'word') return null;
    const stored = item.template.storageKey;
    return stored && !stored.startsWith('local:') ? stored : null;
}

export default function TemplatePicture({ item, page }: { item: TemplateItem; page?: (html: string) => string }) {
    const kind = kindOfFamily(FAMILY_OF_OUTPUT[item.output]);
    if (item.source === 'library') return <DocThumbnail row={item.row} page={page} />;
    if (item.source === 'word') return <FileTile name={item.name} kind={kind} fileKey={storedWordFile(item)} />;
    const slide = starterSlideHtml(item.starter);
    if (slide) {
        return (
            <span aria-hidden="true" data-testid={`starter-thumb-${item.id}`} className="relative block aspect-[4/3] w-full overflow-hidden bg-[var(--ui-bg-subtle)]">
                <Drawn thumb={{ kind: 'deck', html: slide }} title={item.name} />
            </span>
        );
    }
    const sheet = starterPaperHtml(item.starter);
    if (sheet) {
        return (
            <span aria-hidden="true" data-testid={`starter-thumb-${item.id}`} className={`relative block aspect-[4/3] w-full overflow-hidden ${docTypeLook(item.starter).desk}`}>
                <Drawn thumb={{ kind: 'paper', html: sheet }} title={item.name} />
            </span>
        );
    }
    return (
        <span aria-hidden="true" className="flex aspect-[4/3] w-full items-center justify-center bg-[var(--ui-bg-subtle)]">
            <FileKindMark kind={kind} inked />
        </span>
    );
}
