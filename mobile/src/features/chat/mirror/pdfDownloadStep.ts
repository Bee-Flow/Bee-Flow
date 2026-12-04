// GENERATED from agent-hub/src/components/chat/MessageItem/pdfDownloadStep.ts by scripts/gen-shared-mirror.mjs — do not edit
// The row of a document_download that makes a PDF (server integrations/documentPdfDelivery.mts): "Made a PDF",
// and "Making a PDF" while it runs, instead of the download sentence of a spreadsheet.
import type { TranslateFn } from '@/core/i18n';

/** The row of a PDF download, or null for any other step. */
export function pdfDownloadStep(name: string, args: unknown, t: TranslateFn | null, running: boolean): { title: string; detail: string } | null {
    if (name !== 'document_download' || !args || typeof args !== 'object' || (args as { format?: unknown }).format !== 'pdf') return null;
    const [key, fallback] = running ? ['chat_pdf_card.step_doing', 'Making a PDF'] : ['chat_pdf_card.step_done', 'Made a PDF'];
    const fileName = (args as { fileName?: unknown }).fileName;
    return { title: t ? t(key, fallback) : fallback, detail: typeof fileName === 'string' ? fileName.slice(0, 90) : '' };
}
