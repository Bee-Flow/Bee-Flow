/**
 * DIFFERENTIAL lockstep: the activity rows against the web's
 * chatToolCallDisplay.js, getToolLabel and TOOL_NAME_MAP (utils/helpers.ts)
 * and formatDurationMs (timelineParts.jsx), on the same calls.
 */

import fs from 'node:fs';
import ts from 'typescript';

import { AGENT_HUB_SRC, loadWebFunctions, loadWebModule } from '@/shared/testing/webModule';

import { recoveredSteps, stepFileOf } from './officeSteps';
import { describeTool, detailOf, errorOf, formatDurationMs, TOOL_NAME_MAP, toolLabel, toolPayload, visibleTools } from './toolDisplay';
import type { ToolActivity } from './types';

/**
 * helpers.ts as a whole cannot run here (it reads `import.meta`), so the two
 * declarations are cut out of it as text — the map and the function, verbatim —
 * and evaluated together.
 */
function loadToolLabels(): { TOOL_NAME_MAP: Record<string, string>; getToolLabel: (n?: string) => string } {
    const typed = fs.readFileSync(`${AGENT_HUB_SRC}/utils/helpers.ts`, 'utf8');
    const src = ts.transpileModule(typed, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
    const cut = (start: string) => {
        const at = src.indexOf(start);
        if (at < 0) throw new Error(`${start} not found`);
        return src.slice(at, src.indexOf('\n};', at) + 3).replace(/^export /, '');
    };
    const body = `${cut('export const TOOL_NAME_MAP = {')}\n${cut('export const getToolLabel = ')}\nreturn { TOOL_NAME_MAP, getToolLabel };`;
    return new Function(body)();
}

const helpers = loadToolLabels();
const web = loadWebModule<{
    detailOf: (a: unknown) => string;
    errorOf: (r: unknown, p?: unknown) => string | null;
    describeChatTool: (e: unknown, ctx: unknown) => { title: string; detail: string; status: string; error: string | null; durationMs: number | null };
    detailPayload: (e: unknown, r: unknown) => { args: unknown; result: unknown };
    visibleToolHistory: (m: unknown) => unknown[];
    stepFileName: (e: unknown) => string | null;
}>('components/chat/MessageItem/chatToolCallDisplay.ts', { getToolLabel: helpers.getToolLabel });
const timeline = loadWebFunctions<{ formatDurationMs: (ms: unknown) => string | null }>(
    'components/chat/MessageItem/timelineParts.tsx',
    ['formatDurationMs'],
);

const CALLS: ToolActivity[] = [
    { id: '1', name: 'serper_search', status: 'done', args: { query: '  bees   and honey ', limit: 10 }, startTime: 1000, endTime: 2750, result: 'ok' },
    { id: '2', name: 'web_fetch_page', status: 'done', args: { _internal: 'x', url: 'https://example.com' }, resultPreview: '[Tool blocked — PII guard unavailable (fail-closed)]' },
    { id: '3', name: 'gmail_send', status: 'done', args: { body: 'x'.repeat(200) }, result: { error: 'Not connected' } },
    { id: '4', name: 'kb', status: 'running', args: {} },
    { id: '5', name: 'calc', status: 'done', result: { ok: false, reason: 'div by zero' } },
    { id: '6', name: 'x', status: 'done', resultPreview: '{"error":"boom","x":1}' },
    { id: '7', name: 'sequentialthinking', status: 'done' },
    // An engine's wording is never a member's: one plain line instead, live and from a cut-off stored preview.
    { id: '8', name: 'gmail_send', status: 'done', result: { error: 'Operations 1 and 4 both change <w:color> of a run, to different values.' } },
    { id: '9', name: 'x', status: 'done', resultPreview: '{"error":"Say which file: this conversation has \\"a.docx\\" and' },
    { id: '10', name: 'x', status: 'done', resultPreview: '{"error":"Gmail is not connected. Connect it first","code":1}' },
    // A file that was not there: its name in plain words, never the tool's English sentence.
    { id: '11', name: 'x', status: 'done', result: { error: 'There is no file called "Offer.pdf" in this conversation.' } },
    { id: '12', name: 'x', status: 'done', result: { error: 'File not found.' } },
    { id: '13', name: 'web_fetch_page', status: 'done', result: { error: 'Page not found.' } },
    // The tools that work on a file of the chat say in words what they did to which file.
    { id: '14', name: 'office_edit', status: 'done', args: { file: { name: 'Book.xlsx' }, operations: [{ op: 'set_cells' }] } },
    { id: '15', name: 'office_edit', status: 'running', args: { file: 'Brief.docx', operations: [{ op: 'set_style' }, { op: 'format_paragraph' }] } },
    { id: '16', name: 'office_edit', status: 'done', args: { file: 'Deck.pptx', operations: [{ op: 'format_text' }, { op: 'add_picture', image: 'logo.png' }] } },
    { id: '17', name: 'office_inspect', status: 'done', args: { file: 'Deck.pptx', view: 'outline' } },
    { id: '18', name: 'view_file_pages', status: 'done', args: { file: 'Offerte.pdf', pages: '1-2' } },
    { id: '19', name: 'view_file_pages', status: 'running', args: { file: 'Offerte.pdf', region: { page: 2 } } },
    { id: '20', name: 'show_file', status: 'done', args: { file: { name: 'brief.docx' } } },
    { id: '21', name: 'undo_file_change', status: 'done', args: { file: { name: 'Deck.pptx' } } },
    { id: '22', name: 'undo_file_change', status: 'done', args: {}, result: { name: 'Deck.pptx' } },
    { id: '23', name: 'extract_file_images', status: 'done', args: {} },
    // A refusal that steered the assistant, and a PDF render that kept the delivered version: one calm line, no failure.
    { id: '24', name: 'create_word_document', status: 'done', args: { title: 'Brief' }, result: { error: 'This is the person\'s own file "Brief.docx".', steer: 'own_file' } },
    { id: '25', name: 'office_edit', status: 'done', args: { file: 'Deck.pptx' }, result: { error: 'The person selected s2/2.', stored: false, steer: 'selection' } },
    { id: '26', name: 'create_document', status: 'done', args: { docType: 'quote' }, steered: 'existing_document', resultPreview: '{"error":"\\"Offerte.pdf\\" already has its document' },
    { id: '27', name: 'document_download', status: 'done', args: { documentId: 'd1', format: 'pdf' }, result: { success: true, delivered: false, kept: { name: 'Offerte.pdf', version: 2 } } },
    { id: '28', name: 'document_download', status: 'done', args: { format: 'pdf' }, resultPreview: '{"success":true,"delivered":false,"kept":{"name":"Offerte.pdf","version":3}' },
    { id: '29', name: 'document_download', status: 'done', args: { format: 'pdf' }, result: { success: true, delivered: false, renderLimit: { used: 3, max: 3 } } },
    // A PDF's page operations, and the newer picture operations of a workbook and a Word file.
    { id: '30', name: 'office_edit', status: 'done', args: { file: 'Offerte.pdf', operations: [{ op: 'delete_pages' }, { op: 'rotate_pages' }] } },
    { id: '31', name: 'office_edit', status: 'running', args: { file: 'Offerte.pdf', operations: [{ op: 'insert_pages' }] } },
    { id: '32', name: 'office_edit', status: 'done', args: { file: 'Book.xlsx', operations: [{ op: 'insert_rows' }, { op: 'append_rows' }] } },
    { id: '33', name: 'office_edit', status: 'done', args: { file: 'Book.xlsx', operations: [{ op: 'insert_picture' }] } },
    { id: '34', name: 'office_edit', status: 'done', args: { file: 'Brief.docx', operations: [{ op: 'insert_picture' }] } },
    // Pictures: cropped and made, looked at again by name or by asset, and the plain titles of the common steps.
    { id: '35', name: 'crop_image', status: 'done', args: { image: 'asset:abc', box: [0, 0, 1, 1] }, result: { filename: 'crop-1.png' } },
    { id: '36', name: 'crop_image', status: 'running', args: { image: 'header.png' } },
    { id: '37', name: 'generate_image', status: 'done', args: { prompt: 'a bee' }, resultPreview: '{"filename":"bee.png"}' },
    { id: '38', name: 'view_image', status: 'done', args: { name: 'asset:abc' }, result: { filename: 'crop-1.png' } },
    { id: '39', name: 'view_image', status: 'done', args: { name: 'logo.png' } },
    { id: '40', name: 'read_file', status: 'done', args: { name: 'Contract.pdf', pages: '3-5' } },
    { id: '41', name: 'read_file', status: 'done', args: { name: 'Contract.pdf', pages: 2 } },
    { id: '42', name: 'read_file', status: 'done', args: { name: 'Contract.pdf', query: 'notice period' } },
    { id: '43', name: 'read_attachment', status: 'done', args: { name: 'Contract.pdf' } },
    { id: '44', name: 'agent_search', status: 'done', args: { query: 'bees' } },
    { id: '45', name: 'read_url', status: 'running', args: { url: 'https://example.com' } },
    { id: '46', name: 'memory_search', status: 'done', args: { query: 'x' } },
];

/** The same call as a web toolHistory row, with its full result beside it. */
const webEntry = (c: ToolActivity) => ({ name: c.name, args: c.args, status: c.status, startTime: c.startTime, endTime: c.endTime, resultPreview: c.resultPreview, steered: c.steered, filename: c.filename });

describe('the tool rows match the web', () => {
    it('labels every tool the same, mapped or not', () => {
        expect(TOOL_NAME_MAP).toEqual(helpers.TOOL_NAME_MAP);
        for (const name of [...Object.keys(TOOL_NAME_MAP), 'create_calendar_event', 'x', '', undefined]) {
            expect(toolLabel(name)).toBe(helpers.getToolLabel(name));
        }
    });

    it('hides the narrated tool', () => {
        expect(visibleTools(CALLS).map((c) => c.name)).toEqual(
            (web.visibleToolHistory({ toolHistory: CALLS.map(webEntry) }) as { name: string }[]).map((c) => c.name),
        );
    });

    it.each(CALLS.map((c) => [c.name, c] as const))('%s', (_name, call) => {
        for (const streaming of [true, false]) {
            expect(describeTool(call, { streaming })).toEqual(web.describeChatTool(webEntry(call), { result: call.result ?? null, streaming }));
        }
        expect(detailOf(call.args)).toBe(web.detailOf(call.args));
        expect(errorOf(call.result ?? null, call.resultPreview)).toBe(web.errorOf(call.result ?? null, call.resultPreview));
        const theirs = web.detailPayload(webEntry(call), call.result ?? null);
        const mine = toolPayload(call);
        expect(mine.result === null).toBe(theirs.result == null);
    });

    it('counts a step the assistant recovered from the same way: the same tool, or a later step on the same file', () => {
        const steps = loadWebModule<{ recoveredSteps: typeof recoveredSteps }>('components/chat/MessageItem/stepRecovery.ts');
        const calls = [
            { name: 'office_edit', args: { file: 'Deck.pptx' }, status: 'failed' },
            { name: 'office_inspect', args: { file: 'deck.pptx' }, status: 'done' },
            { name: 'serper_search', args: { query: 'x' }, status: 'failed' },
            { name: 'show_file', args: { file: { name: 'Other.docx' } }, status: 'failed' },
            { name: 'serper_search', args: { query: 'y' }, status: 'done' },
        ];
        const names = calls.map((c) => c.name);
        const statuses = calls.map((c) => c.status);
        const files = calls.map((c) => stepFileOf(c.args));
        expect([...recoveredSteps(names, statuses, files)]).toEqual([...steps.recoveredSteps(names, statuses, files)]);
        expect([...recoveredSteps(names, statuses, files)]).toEqual([0, 2]);
        expect(calls.map((c) => stepFileOf(c.args))).toEqual(calls.map((c) => web.stepFileName({ name: c.name, args: c.args })?.toLowerCase() ?? null));
    });

    it('formats durations the same', () => {
        for (const ms of [0, 840, 999.6, 1000, 1750, 61234, -3, NaN, undefined]) {
            expect(formatDurationMs(ms as number)).toBe(timeline.formatDurationMs(ms));
        }
    });
});
