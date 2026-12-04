// Files a tool built (a presentation, a Word document, a workbook, a PDF): one card per file. Rendered from the tool
// RESULT, not from the model's text, so a file is never lost because the reply forgot the link. A deck with a copy
// in Documents shows its slides in the card (DeckSlidesCard), a PDF its pages (PdfPagesCard); every other file is
// the plain card.
import DeckSlidesCard from './DeckSlidesCard';
import { FileCardRow, fileKind, type GeneratedFile } from './FileCard';
import { groupFileCards, newestVersionOf, type FileCardGroup } from './fileCardGroups';
import PdfCheckLine from './PdfCheckLine';
import PdfPagesCard from './PdfPagesCard';
import type { LoadDeckHtml } from './deckSlides';
import type { ChatMessage } from './messageTypes';

/**
 * One card: a deck with its slides, a PDF with its pages (both need their Documents copy), else the plain card; a new
 * version of a PDF whose pages were replaced carries the check of those pages against the version before under it.
 */
function FileCardFor({ group, newest, loadDeckHtml }: { group: FileCardGroup; newest: number | null; loadDeckHtml?: LoadDeckHtml }) {
    const { file } = group;
    const kind = fileKind(file);
    if (kind === 'presentation' && file.documentId) return <DeckSlidesCard file={file} loadHtml={loadDeckHtml} newest={newest} />;
    if (kind === 'pdf' && file.documentId) return <PdfPagesCard file={file} />;
    const row = <FileCardRow file={file} changes={group.versions} newest={newest} />;
    if (!file.check) return row;
    return <div className="flex max-w-md flex-col gap-1.5">{row}<PdfCheckLine check={file.check} /></div>;
}

/**
 * One card per file of the answer, its newest version (fileCardGroups.ts). `allMessages`: the whole chat, to know
 * whether a newer version of the file exists. `loadDeckHtml`: where a deck's slides are read from (its preview
 * route when left out).
 */
export function GeneratedFiles({ msg, allMessages, loadDeckHtml }: { msg: ChatMessage; allMessages?: readonly unknown[]; loadDeckHtml?: LoadDeckHtml }) {
    const groups = groupFileCards(msg.files as GeneratedFile[]);
    if (!groups.length) return null;
    return (
        <div className="mt-3 flex flex-col gap-2" data-testid="generated-files">
            {groups.map((group) => (
                <FileCardFor key={group.file.documentId || group.file.officeOf?.name || group.file.name || group.file.url} group={group} newest={newestVersionOf(group.file, allMessages)} loadDeckHtml={loadDeckHtml} />
            ))}
        </div>
    );
}
