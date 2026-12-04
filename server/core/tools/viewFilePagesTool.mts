/**
 * view_file_pages: the AI sees pages of a PDF or Office file of this conversation as pictures,
 * with every value the Privacy Shield replaced (or would replace) covered.
 *
 *   view_file_pages { file?, pages (required, "1-2"), region?: { page, x, y, w, h }, sheet? }
 *     → the pictures, each with its label and the file version it shows (onViewImage; the chat puts them in this
 *       result, ../../usecases/ai/directChat/roundPictures.mts), and for the model
 *       { seen: "You are looking at pages 1–2 of <file> (version 3, …)", name, totalPages, shown: [{ page, covered }],
 *         notShown: [{ page, reason }] }
 *
 * An Office file the converter has not drawn yet (a version made a moment ago in this turn) is waited for
 * (VIEW_PAGES_RENDER_WAIT_MS, ../documents/pagePictures/fileSource.mts): the converter never waits itself, so
 * without that a look right after an edit always came back empty.
 *
 * Which files: only those of this conversation and turn whose original bytes sit under the
 * caller's own users/<id>/ prefix (core/documents/officeFileRef.mts; read with readOwnFile, which
 * checks the prefix again). An Office file becomes a PDF only through the preview source
 * (core/documents/preview/previewSource.mts); while no renderer is connected there it is refused.
 *
 * Privacy: core/documents/pagePictures/ (mask.mts says when a page is not shown). With the shield
 * off, pages go as they are, as an uploaded picture does. With it on, the chat gets a trust row
 * (pagePictures/trustRow.mts) in its own event.
 *
 * Caps: VIEW_PAGES_MAX_PER_CALL pages per call (a contact sheet takes up to 9 on one picture),
 * VIEW_PAGES_MAX_PER_TURN pictures per answer, VIEW_PAGES_MAX_FILE_BYTES (pagePictures/limits.mts).
 */
import { createRequire } from 'node:module';
import type { ChatFile, ImagePart } from '../documents/chatFiles.mts';
import { OfficeFileUnavailable } from '../documents/officeFileVersions.mts';
import { parsePageRange } from '../documents/pageMarks.mts';
import { pagePictureLimits, type PagePictureLimits } from '../documents/pagePictures/limits.mts';
import { NOT_SHOWN_TEXT } from '../documents/pagePictures/mask.mts';
import { pagePictureLabel } from '../documents/pagePictures/promptPictures.mts';
import type { ResolvedOfficeFile } from '../documents/officeFileRef.mts';
import { showPages, type Region, type ShowDeps, type ShowResult } from '../documents/pagePictures/showPages.mts';
import { shieldStateOf, type ShieldState } from '../documents/pagePictures/shieldDeps.mts';
import { FILE_PICTURES_EVENT, pagesShownRow } from '../documents/pagePictures/trustRow.mts';
import { defaultPictureFileDeps, pictureFileFor, pictureFilesPresent, pdfBytesOf, realWait, turnFiles, type PictureFileContext, type PictureFileDeps, type RenderWait } from '../documents/pagePictures/fileSource.mts';
import { canRenderOffice } from '../documents/preview/previewSource.mts';
import { extractFileImagesTool } from './extractFileImagesTool.mts';
import { inPersonWords, PAGES_NOT_SHOWN, type WordsDeps } from '../documents/pagePictures/pagesWords.mts';
import { personLocale } from '../../i18n/personLocale.mts';

const nodeRequire = createRequire(import.meta.url);

export const VIEW_FILE_PAGES = 'view_file_pages';

/** What the answer says when no picture came: once, without handing the check to the person. */
export const SAY_ONCE = 'Say once in your answer that you could not look at the pages; never ask the person to check them.';

export const VIEW_FILE_PAGES_DESCRIPTION = 'See pages of a PDF or Office file of this conversation as pictures, to judge how they look (layout, spacing, '
    + 'contrast, where a logo sits), also after you changed it. Not for reading text (read_file). pages is required ("1-2"); at most 4 per call '
    + 'and 6 per answer. sheet:true puts up to 9 pages small on one picture; region {page, x, y, w, h} (fractions from the top left) is a '
    + 'close-up. With the Privacy Shield on, personal values are covered; a page that cannot be checked is not shown and the result says why. '
    + 'Then say what you saw.';

export function viewFilePagesTool() {
    return {
        type: 'function',
        function: {
            name: VIEW_FILE_PAGES,
            description: VIEW_FILE_PAGES_DESCRIPTION,
            parameters: {
                type: 'object',
                properties: {
                    file: { type: 'object', description: 'Which file: { name, version? } as listed; leave out when there is one.', properties: { name: { type: 'string' }, version: { type: 'integer', minimum: 1 } } },
                    pages: { type: 'string', description: 'Pages such as "1", "1-2" or "3-5".' },
                    region: {
                        type: 'object', description: 'A close-up: page plus x, y, w, h as fractions 0..1 of the page from the top left.',
                        properties: { page: { type: 'integer', minimum: 1 }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
                    },
                    sheet: { type: 'boolean', description: 'All asked pages small on one picture (at most 9).' },
                },
                required: ['pages'],
            },
        },
    };
}

/**
 * The picture tools a turn offers: view_file_pages when the model sees pictures and the
 * conversation holds a PDF, or an Office file while the preview source can draw one;
 * extract_file_images when it holds a PDF or an Office file. Neither names a file, so the
 * definitions stay the same while files are added.
 */
export function filePictureTools(files: readonly ChatFile[], userId: string | null | undefined, opts: { vision: boolean; attachments?: unknown; officeRenders?: boolean }) {
    const present = pictureFilesPresent(files, userId, opts.attachments);
    const tools = [];
    if (opts.vision && (present.pdf || (present.office && (opts.officeRenders ?? canRenderOffice())))) tools.push(viewFilePagesTool());
    if (present.pdf || present.office) tools.push(extractFileImagesTool());
    return tools;
}

export interface ViewPagesContext extends PictureFileContext {
    /** Shows a picture this turn; `meta.file` is the file version it is a page of. */
    onViewImage?: ((part: ImagePart, label: string, meta?: { file: { name: string; storageKey: string } }) => void) | null;
    orgShield?: unknown;
    /** The chat request (the person's languages). */
    req?: unknown;
    send?: ((event: string, data: unknown) => void) | null;
}

export interface ViewPagesDeps extends PictureFileDeps {
    limits: PagePictureLimits;
    runJob: ShowDeps['runJob'];
    maskDeps(state: ShieldState, ctx: ViewPagesContext, file: ChatFileRef, totalPages: number): ReturnType<ShowDeps['maskDeps']>;
    /** How a call waits for the converter (default: VIEW_PAGES_RENDER_WAIT_MS of real time). */
    wait?: RenderWait;
    /** The person's language for a failure's first sentence (default: their account's, else the request's). */
    personWords?: { locale(ctx: ViewPagesContext): Promise<string>; getStrings?: WordsDeps['getStrings'] };
}
type ChatFileRef = { name: string; version: number };
type Result = Record<string, unknown>;

/** Pictures shown so far in a turn, per turn (the turn's own objects are the key). */
const shownInTurn = new WeakMap<object, number>();
const turnKey = (ctx: ViewPagesContext): object | null => (ctx.officeFiles as object | null | undefined) ?? (ctx.chatFiles as object | null | undefined) ?? null;

function regionOf(raw: unknown): { region: Region | null } | { error: string } {
    if (raw === undefined || raw === null) return { region: null };
    const r = raw as Record<string, unknown>;
    const n = (k: string) => Number(r[k]);
    const region = { page: n('page'), x: n('x'), y: n('y'), w: n('w'), h: n('h') };
    const fractions = [region.x, region.y, region.w, region.h].every((v) => Number.isFinite(v) && v >= 0 && v <= 1);
    if (!Number.isInteger(region.page) || region.page < 1 || !fractions || region.w <= 0 || region.h <= 0 || region.x + region.w > 1.0001 || region.y + region.h > 1.0001) {
        return { error: 'A region is { page, x, y, w, h } with x, y, w and h as fractions from 0 to 1 of the page, measured from the top left.' };
    }
    return { region };
}

/** The pages asked, within the call cap; the rest come back as not shown. */
function pagesOf(raw: unknown, sheet: boolean, perCall: number): { pages: number[]; over: number[] } | { error: string } {
    const range = parsePageRange(raw);
    if (!range) return { error: 'Name the pages to show, such as pages:"1" or pages:"1-2".' };
    const cap = sheet ? 9 : perCall;
    const to = Math.min(range.to, range.from + 49);
    const all = Array.from({ length: to - range.from + 1 }, (_, i) => range.from + i);
    return { pages: all.slice(0, cap), over: all.slice(cap, cap + 10) };
}

/** Each picture to the turn, named with its file, pages and version, and with the file it shows (../../usecases/ai/directChat/roundPictures.mts). */
function attach(ctx: ViewPagesContext, file: ResolvedOfficeFile, result: ShowResult): void {
    for (const p of result.pictures) {
        const part: ImagePart = { type: 'image_url', image_url: { url: `data:image/png;base64,${p.png.toString('base64')}`, detail: 'auto' } };
        ctx.onViewImage?.(part, pagePictureLabel(file.name, p.pages, file.version), { file: { name: file.name, storageKey: file.storageKey } });
    }
}

/** "pages 1–2", "page 3", "pages 1, 3". */
function pagesText(pages: readonly number[]): string {
    if (pages.length === 1) return `page ${pages[0]}`;
    const run = pages.every((p, i) => i === 0 || p === (pages[i - 1] as number) + 1);
    return run ? `pages ${pages[0]}–${pages[pages.length - 1]}` : `pages ${pages.join(', ')}`;
}

function answer(file: { name: string; version: number }, result: ShowResult, over: number[], turnCapped: number[]): Result {
    const { name } = file;
    const notShown = [
        ...result.notShown.map((n) => ({ page: n.page, reason: n.reason === 'not_in_file' ? `The file has ${result.totalPages} pages.` : NOT_SHOWN_TEXT[n.reason] })),
        ...over.map((page) => ({ page, reason: 'Not in this call: ask for at most a few pages at a time.' })),
        ...turnCapped.map((page) => ({ page, reason: 'The pictures for this answer are used up; judge from what you have seen.' })),
    ];
    const seen = result.shown.map((s) => s.page);
    const out: Result = seen.length
        ? { seen: `You are looking at ${pagesText(seen)} of "${name}" (version ${file.version}, ${result.totalPages} page${result.totalPages === 1 ? '' : 's'}): each picture is labelled "${pagePictureLabel(name, [seen[0] as number], file.version)}" and so on. Say what you see.` }
        : {};
    Object.assign(out, { name, totalPages: result.totalPages, shown: result.shown });
    if (notShown.length) out.notShown = notShown;
    if (!seen.length) out.say = SAY_ONCE;
    return out;
}

interface Request { pages: number[]; over: number[]; region: Region | null; sheet: boolean }

/** The call's pages, region and sheet flag, or why they cannot be read. */
function requestOf(args: Record<string, unknown>, perCall: number): Request | { error: string } {
    const regionArg = regionOf(args.region);
    if ('error' in regionArg) return regionArg;
    const { region } = regionArg;
    const sheet = args.sheet === true;
    const asked = region ? { pages: [region.page], over: [] } : pagesOf(args.pages, sheet, perCall);
    if ('error' in asked) return asked;
    return { ...asked, region, sheet };
}

/** The pages this turn still has pictures for (a sheet is one picture), and the rest. */
function withinTurn(req: Request, used: number, perTurn: number): { pages: number[]; capped: number[] } {
    const left = perTurn > 0 ? Math.max(0, perTurn - used) : Infinity;
    const n = req.sheet ? Math.min(1, left) * req.pages.length : Math.min(left, req.pages.length);
    return { pages: req.pages.slice(0, n), capped: req.pages.slice(n) };
}

/** Tell the chat which pages went with how many values covered (nothing with the shield off). */
function noteTrust(ctx: ViewPagesContext, state: ShieldState, name: string, result: ShowResult): void {
    const covered = result.shown.reduce((n, s) => n + s.covered, 0);
    const row = pagesShownRow(state, name, { shown: result.shown.map((s) => s.page), covered, notShown: result.notShown.length });
    if (row) ctx.send?.(FILE_PICTURES_EVENT, { rows: [row] });
}

const notSeen = (error: string): Result => ({ error: `${error} ${SAY_ONCE}` });

function failure(err: unknown): Result {
    if (err instanceof OfficeFileUnavailable || (err instanceof Error && err.name === 'PagePicturesError')) return notSeen((err as Error).message);
    (nodeRequire('../../utils/bestEffort') as { bestEffort: (l: string, e: unknown) => void }).bestEffort('tools/viewFilePages', err);
    return notSeen(PAGES_NOT_SHOWN);
}

/** A failure's first sentence in the person's language (the step list shows it); the rest stays for the model. */
async function inTheirWords(result: Result, ctx: ViewPagesContext, deps: ViewPagesDeps): Promise<Result> {
    // Without the chat's request there is no person to say it to (a test, an automation): the model's sentence stays.
    if (typeof result.error !== 'string' || (!deps.personWords && !ctx.req)) return result;
    try {
        const words = deps.personWords ?? { locale: (c: ViewPagesContext) => personLocale(c.req as Parameters<typeof personLocale>[0], String(c.userId)) };
        return { ...result, error: await inPersonWords(result.error, await words.locale(ctx), { getStrings: words.getStrings }) };
    } catch {
        return result;
    }
}

const NO_VISION = 'This model cannot look at pictures, so pages cannot be shown. Use office_inspect view "layout" for the layout facts.';

/** How a call waits for the converter: the given clock, else real time up to VIEW_PAGES_RENDER_WAIT_MS. */
const waitOf = (deps: ViewPagesDeps): RenderWait => deps.wait ?? realWait(deps.limits.renderWaitMs);

/** view_file_pages. Never throws. */
export async function executeViewFilePages(raw: unknown, ctx: ViewPagesContext, deps: ViewPagesDeps = defaultViewPagesDeps()): Promise<Result> {
    return inTheirWords(await viewPages(raw, ctx, deps), ctx, deps);
}

async function viewPages(raw: unknown, ctx: ViewPagesContext, deps: ViewPagesDeps): Promise<Result> {
    const userId = ctx.userId;
    if (!userId) return { error: 'Sign in to look at a file.' };
    if (typeof ctx.onViewImage !== 'function') return { error: NO_VISION };
    const req = requestOf((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, deps.limits.perCall);
    if ('error' in req) return req;
    const found = pictureFileFor((raw as Record<string, unknown> | null)?.file, ctx);
    if ('error' in found) return found;
    const key = turnKey(ctx);
    const used = key ? shownInTurn.get(key) ?? 0 : 0;
    const { pages, capped } = withinTurn(req, used, deps.limits.perTurn);
    if (!pages.length) return answer(found.file, { totalPages: 0, pictures: [], shown: [], notShown: [] }, req.over, capped);
    try {
        const pdf = await pdfBytesOf(found.file, userId, deps, deps.limits.maxFileBytes, waitOf(deps));
        if ('error' in pdf) return notSeen(pdf.error);
        const state = shieldStateOf(ctx.orgShield);
        const file = { name: found.file.name, version: found.file.version };
        const result = await showPages(pdf.bytes, { pages, region: req.region, sheet: req.sheet }, state, {
            runJob: deps.runJob, limits: deps.limits, maskDeps: (total) => deps.maskDeps(state, ctx, file, total),
        });
        if (key) shownInTurn.set(key, used + result.pictures.length);
        attach(ctx, found.file, result);
        noteTrust(ctx, state, found.file.name, result);
        return answer(found.file, result, req.over, capped);
    } catch (err) {
        return failure(err);
    }
}

/** The real dependencies. */
export function defaultViewPagesDeps(): ViewPagesDeps {
    return {
        ...defaultPictureFileDeps(),
        limits: pagePictureLimits(),
        runJob: async (handler, bytes, args) => (await import('../documents/pagePictures/job.mts')).runPagePicturesJob(handler, bytes, args),
        maskDeps: async (state, ctx, file, totalPages) => {
            const { realMaskDeps } = await import('../documents/pagePictures/shieldDeps.mts');
            const { expectedTokensFor } = await import('../documents/pagePictures/expectedTokens.mts');
            const upload = file.version === 1 ? turnFiles(ctx).find((f: ChatFile) => f.name.toLowerCase() === file.name.toLowerCase() && (f.version ?? 1) === 1) : null;
            const load = (nodeRequire('../documents/extractedTextStore') as { loadExtractedTextCached: (k: string) => Promise<string | null> }).loadExtractedTextCached;
            const expected = await expectedTokensFor(upload, totalPages, load);
            return realMaskDeps({ state, conversationId: ctx.conversationId ?? null, ...(expected ? { expectedTokens: expected } : {}) });
        },
    };
}
