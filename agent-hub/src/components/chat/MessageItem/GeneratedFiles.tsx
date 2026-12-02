// Files a tool built (a presentation, a Word document, a workbook, a PDF): one card per file. Rendered from the tool
// RESULT, not from the model's text, so a file is never lost because the reply forgot the link. A deck with a copy
// in Documents shows its slides in the card (DeckSlidesCard), a PDF its pages (PdfPagesCard); every other file is
// the plain card.
import DeckSlidesCard from './DeckSlidesCard';
import { FileCardRow, fileKind, type GeneratedFile } from './FileCard';
import PdfPagesCard from './PdfPagesCard';
import type { LoadDeckHtml } from './deckSlides';
import type { ChatMessage } from './messageTypes';

/** One card: a deck with its slides, a PDF with its pages (both need their Documents copy), else the plain card. */
function FileCardFor({ file, loadDeckHtml }: { file: GeneratedFile; loadDeckHtml?: LoadDeckHtml }) {
    const kind = fileKind(file);
    if (kind === 'presentation' && file.documentId) return <DeckSlidesCard file={file} loadHtml={loadDeckHtml} />;
    if (kind === 'pdf' && file.documentId) return <PdfPagesCard file={file} />;
    return <FileCardRow file={file} />;
}

/** `loadDeckHtml`: where a deck's slides are read from (its preview route when left out). */
export const GeneratedFiles = ({ msg, loadDeckHtml }: { msg: ChatMessage; loadDeckHtml?: LoadDeckHtml }) => (
    <div className="mt-3 flex flex-col gap-2" data-testid="generated-files">
        {(msg.files as GeneratedFile[]).map((f: GeneratedFile, i: number) => <FileCardFor key={i} file={f} loadDeckHtml={loadDeckHtml} />)}
    </div>
);
