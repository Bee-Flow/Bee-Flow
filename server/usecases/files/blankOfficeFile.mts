/**
 * A new, empty Word, Excel or PowerPoint file ("New" in Documents), made by the builders the chat's
 * create_word_document, create_spreadsheet and create_presentation use, so it looks like any file Bee makes: a Word
 * file in the organisation's house style, a workbook with one empty sheet named in the person's language, a deck
 * with one title slide in the organisation's look.
 *
 *   blankOfficeBytes(kind, { title, sheetName, orgId?, userId? }) → the file's bytes
 */
import { createRequire } from 'node:module';
import { withBlankWordStyles } from './blankWordStyles.mts';

const nodeRequire = createRequire(import.meta.url);

export type BlankKind = 'word' | 'excel' | 'powerpoint';
export const BLANK_FORMAT: Readonly<Record<BlankKind, string>> = Object.freeze({ word: 'docx', excel: 'xlsx', powerpoint: 'pptx' });

interface Built { buffer?: Buffer; error?: string }

/** A Word file needs a paragraph to be a file at all: one that shows nothing. */
const NOTHING_SHOWN = '​';

function builtBytes(built: Built, kind: BlankKind): Buffer {
    if (!built.buffer) throw new Error(`The empty ${kind} file could not be made: ${built.error ?? 'no bytes'}`);
    return built.buffer;
}

export async function blankOfficeBytes(kind: BlankKind, ctx: { title: string; sheetName: string; orgId?: string | null; userId?: string | null }): Promise<Buffer> {
    if (kind === 'word') {
        const { buildWordDocument } = nodeRequire('../../integrations/wordDocumentTools.js') as { buildWordDocument(a: Record<string, unknown>, c: Record<string, unknown>): Promise<Built> };
        return withBlankWordStyles(builtBytes(await buildWordDocument({ markdown: NOTHING_SHOWN, title: '', pageNumbers: false }, { orgId: ctx.orgId ?? null }), kind));
    }
    if (kind === 'excel') {
        const { buildSpreadsheetFile } = nodeRequire('../../integrations/spreadsheetTools.js') as { buildSpreadsheetFile(a: Record<string, unknown>): Promise<Built> };
        return builtBytes(await buildSpreadsheetFile({ sheets: [{ name: ctx.sheetName, rows: [['']] }] }), kind);
    }
    const { featureModule } = nodeRequire('../../core/featureModules.js') as { featureModule(name: string): { renderPresentation(a: Record<string, unknown>): Promise<Built> } };
    const out = await featureModule('services/presentationRenderer').renderPresentation({
        deck: { title: ctx.title, slides: [] }, title: ctx.title, orgId: ctx.orgId ?? null, houseStyle: true,
    });
    return builtBytes(out, kind);
}
