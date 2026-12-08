/**
 * The search service's answer (integrations/agentSearchTools.js, the HTTP
 * path) as the markdown the model reads, with the pictures it named kept for
 * the member first.
 *
 *   keepServiceImages(results, data, ctx)   the pictures, downloaded and kept within the
 *                                           search's time budget (core/webSearch/webImages.mts);
 *                                           keyed by the hit's index, and 'knowledge'
 *   serviceMarkdown({ query, modeUsed, results, maxTokens, data, images })   the answer to one query
 *   serviceMarkdownOf(searches, maxTokens)  one answer for the queries of a call, each asked on its own
 *   servicePicturesLater(results, images, ctx)   for the hits still without a picture, the og:image of their
 *                                           page's head, kept after the text for the card only
 *                                           (core/webSearch/latePictures.mts); keyed by the hit's url, or null
 *
 * Google's answer box, knowledge panel, the date, site and picture per hit and
 * related questions come from this server's own search route (routes/search.js);
 * the hosted search service sends only the hits, and then the answer is just
 * those. A hit's picture arrives as `image` or `metadata.image`, a string or
 * `{ url }`; a service that sends none gives an answer without pictures.
 */

import {
    createImageCollector, webSearchImageBudgetMs, imageLine, imagesPerSearch, IMAGE_USE_NOTE,
    type CollectorDeps, type ImageOwner, type StoredImage,
} from '../core/webSearch/webImages.mts';
import { canKeepImages } from '../core/webSearch/webImages.mts';
import { createLatePictures, type LateDeps } from '../core/webSearch/latePictures.mts';
import { CITATION_NOTE } from '../core/webSearch/searchCall.mts';
import type { OnWebResults } from '../core/webSearch/searchCard.mts';
import type { IconDeps } from '../core/webSearch/siteIcons.mts';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log') as { info: (...a: unknown[]) => void };

export interface ServiceResult {
    title?: string;
    url?: string;
    score?: number;
    markdown?: string;
    image?: unknown;
    metadata?: { published?: string | null; site?: string | null; kind?: string | null; image?: unknown };
}
export interface ServiceAnswer { title?: string; text?: string; url?: string; image?: unknown }
export interface ServiceResponse {
    results?: ServiceResult[];
    mode_used?: string;
    answer?: ServiceAnswer | null;
    knowledge?: ServiceAnswer | null;
    related_questions?: string[];
}
/**
 * The member the pictures are kept for (none: no pictures), the download seams of a test, and who gets the
 * web results card of the search (core/webSearch/searchCard.mts; only the chats ask for one).
 */
export interface SearchContext { imageOwner?: ImageOwner | null; imageDeps?: CollectorDeps & LateDeps & IconDeps; onResults?: OnWebResults | null }

function answerBlock(label: string, a: ServiceAnswer | null | undefined, image: StoredImage | null = null): string {
    if (!a || !a.text) return '';
    const from = a.url ? ` ([source](${a.url}))` : '';
    return `**${label}${a.title ? `: ${a.title}` : ''}**${from}\n${a.text}${image ? `\n${imageLine(image)}` : ''}`;
}

/** A hit's picture address as the service sends it. */
function serviceImageOf(r: ServiceResult): string {
    for (const v of [r.image, r.metadata?.image]) {
        if (typeof v === 'string' && v) return v;
        if (v && typeof v === 'object' && typeof (v as { url?: unknown }).url === 'string') return (v as { url: string }).url;
    }
    return '';
}

export async function keepServiceImages(results: ServiceResult[], data: ServiceResponse, ctx: SearchContext): Promise<Map<string, StoredImage>> {
    const images = createImageCollector({ owner: ctx.imageOwner, max: imagesPerSearch(), deadline: Date.now() + webSearchImageBudgetMs(), deps: ctx.imageDeps });
    if (data.knowledge && typeof data.knowledge.image === 'string') images.add('knowledge', [data.knowledge.image]);
    results.forEach((r, i) => {
        const url = serviceImageOf(r);
        if (url) images.add(String(i), [url]);
    });
    return images.settle();
}

/**
 * The pictures of the hits that have none after the search's own (`images`): read from their page heads after the
 * text is ready, for the card only. Null when no card is asked for or no picture may be kept.
 */
export function servicePicturesLater(results: ServiceResult[], images: Map<string, StoredImage>, ctx: SearchContext): Promise<Map<string, StoredImage>> | null {
    if (!ctx.onResults || !canKeepImages(ctx.imageOwner)) return null;
    const late = createLatePictures({ owner: ctx.imageOwner, deps: ctx.imageDeps });
    let asked = 0;
    results.forEach((r, i) => {
        const url = r.url && URL.canParse(r.url) ? new URL(r.url).href : '';
        if (!url || images.has(String(i))) return;
        // Keyed as the card keys its source (searchCard.mts), so the update finds it.
        late.readHead(url, url);
        asked += 1;
    });
    if (!asked) return null;
    return late.settle().then(({ images: kept, counts }) => {
        log.info(`[AgentSearch] late pictures=${counts.ms}ms (heads read ${counts.reads}, found ${counts.found}, kept ${counts.kept})`);
        return kept;
    });
}

function section(r: ServiceResult, n: number, maxTokens: number, image: StoredImage | undefined): string {
    const title = r.title || 'Untitled';
    const url = r.url || '';
    const score = typeof r.score === 'number' ? Math.round(r.score * 100) : '';
    const meta = [r.metadata?.site, r.metadata?.published, r.metadata?.kind === 'pdf' ? 'PDF' : ''].filter(Boolean).join(' · ');
    const content = r.markdown ? r.markdown.substring(0, maxTokens) : '';
    const header = url ? `### [${n}. ${title}](${url})` : `### ${n}. ${title}`;
    return `${header}${score ? ` (relevance: ${score}%)` : ''}${meta ? `\n*${meta}*` : ''}${image ? `\n${imageLine(image)}` : ''}\n\n${content}`;
}

/** One query of a call as the service answered it: its hits, or (`error`) why it has none. */
export interface ServiceSearch {
    query: string; modeUsed: string; results: ServiceResult[]; data: ServiceResponse; images?: Map<string, StoredImage>; error?: string;
}

/** The part of the answer for one query; its hits are numbered from `first`. */
function queryBlock(s: ServiceSearch, first: number, maxTokens: number, heading: string): string {
    if (!s.results.length) return `${heading}${s.error ? `This search failed: ${s.error}` : 'No results for this query.'}`;
    const images = s.images || new Map<string, StoredImage>();
    const featured = [answerBlock('Quick answer (Google)', s.data.answer), answerBlock('About', s.data.knowledge, images.get('knowledge') || null)].filter(Boolean);
    const sections = s.results.map((r, i) => section(r, first + i, maxTokens, images.get(String(i))));
    return `${heading}${featured.length ? `${featured.join('\n\n')}\n\n---\n\n` : ''}${sections.join('\n\n---\n\n')}`;
}

/**
 * One markdown answer for all the queries of a call: the hits numbered on through the queries, and the sources
 * listed once at the end, where the chat's steps line reads them (core/tools/stepFacts.mts).
 */
export function serviceMarkdownOf(searches: ServiceSearch[], maxTokens: number): string {
    const all = searches.flatMap((s) => s.results);
    const several = searches.length > 1;
    let first = 1;
    const blocks = searches.map((s, i) => {
        const block = queryBlock(s, first, maxTokens, several ? `## Search ${i + 1}: "${s.query}"\n\n` : '');
        first += s.results.length;
        return block;
    });
    const sourcesList = all.map((r, i) => {
        const title = r.title || 'Untitled';
        return r.url ? `[${i + 1}] [${title}](${r.url})` : `[${i + 1}] ${title}`;
    }).join('\n');
    const asked = searches.flatMap((s) => (Array.isArray(s.data.related_questions) ? s.data.related_questions : []));
    const questions = [...new Set(asked.filter((q) => typeof q === 'string' && q))];
    const related = questions.length ? `\n\n**People also ask:** ${questions.join(' · ')}` : '';
    const imageNote = searches.some((s) => s.images?.size) ? `\n\n> ${IMAGE_USE_NOTE}` : '';
    const modeUsed = (searches.find((s) => s.results.length) || searches[0]).modeUsed;
    return `# Search Results for: ${searches.map((s) => `"${s.query}"`).join(', ')}
**Mode:** ${modeUsed} | **Results:** ${all.length}

---

${blocks.join('\n\n---\n\n')}

---

## Sources
${sourcesList}${related}

> **IMPORTANT:** ${CITATION_NOTE}${imageNote}`;
}

export function serviceMarkdown({ query, modeUsed, results, maxTokens, data, images = new Map() }: {
    query: string; modeUsed: string; results: ServiceResult[]; maxTokens: number; data: ServiceResponse; images?: Map<string, StoredImage>;
}): string {
    return serviceMarkdownOf([{ query, modeUsed, results, data, images }], maxTokens);
}
