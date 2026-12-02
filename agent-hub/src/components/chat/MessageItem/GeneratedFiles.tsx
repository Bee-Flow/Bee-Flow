// Files a tool built (a presentation, a Word document, a workbook): one card per file. Rendered from the tool
// RESULT, not from the model's text, so a file is never lost because the reply forgot the link. A deck with a copy
// in Documents shows its slides in the card (DeckSlidesCard); every other file is the plain card.
import DeckSlidesCard from './DeckSlidesCard';
import { FileCardRow, fileKind, type GeneratedFile } from './FileCard';
import type { LoadDeckHtml } from './deckSlides';
import type { ChatMessage } from './messageTypes';

/** `loadDeckHtml`: where a deck's slides are read from (its preview route when left out). */
export const GeneratedFiles = ({ msg, loadDeckHtml }: { msg: ChatMessage; loadDeckHtml?: LoadDeckHtml }) => (
    <div className="mt-3 flex flex-col gap-2" data-testid="generated-files">
        {(msg.files as GeneratedFile[]).map((f: GeneratedFile, i: number) => (
            fileKind(f) === 'presentation' && f.documentId ? <DeckSlidesCard key={i} file={f} loadHtml={loadDeckHtml} /> : <FileCardRow key={i} file={f} />
        ))}
    </div>
);
