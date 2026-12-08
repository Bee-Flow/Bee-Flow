/**
 * How deep one CPU web search goes and the markdown the model reads of it (./nodeSearchTools.js).
 *
 *   searchSettings(args, defaults)              mode, results, pages read, excerpt budget and period of a call
 *   formatResults({ searches, settings, today })   one markdown result for all the queries of a call
 *   noResults(queries, searchMode)              the recoverable error of a call that found nothing
 *
 * The depth is the server's: the administrator's stored defaults (Admin → AI configuration → Search & retrieval),
 * else the WEB_SEARCH_DEFAULT_* settings (core/webSearch/searchCall.mts). The tool definition offers the model only the
 * period (`recency`). A result count, a page count or a detail level that a call still carries (pinned on an agent,
 * a tier or a saved step) is read as a minimum: it can deepen the search and never makes it shallower. A mode is
 * ignored.
 *
 * One call gives one result: the hits are numbered on through the queries and the sources are listed once at
 * the end, where the chat's steps line reads them (core/tools/stepFacts.mts).
 */

import { createRequire } from 'node:module';
import { imageLine, IMAGE_USE_NOTE, type StoredImage } from '../core/webSearch/webImages.mts';
import { CITATION_NOTE, defaultPageChars, defaultPages, defaultResults } from '../core/webSearch/searchCall.mts';

const nodeRequire = createRequire(import.meta.url);
const { RECENCY_VALUES } = nodeRequire('./serperSearch') as { RECENCY_VALUES: readonly string[] };

const RECENCY_LABELS: Record<string, string> = { day: 'past 24 hours', week: 'past week', month: 'past month', year: 'past year' };
const DETAIL_LEVELS = ['basic', 'detailed', 'highly_detailed'];

export interface SearchModeDefaults {
    max_results?: string | number; fetch_top_n?: string | number; detail_level?: string; max_tokens_markdown?: string | number;
}
export interface AgentSearchDefaults { mode?: string; web?: SearchModeDefaults; web_fast?: SearchModeDefaults }
export interface SearchSettings {
    searchMode: string; isWebFast: boolean; maxResults: number; fetchTopN: number; detailLevel: string; budget: number; recency: string | null;
}

const int = (v: unknown): number => Number.parseInt(String(v ?? ''), 10) || 0;
const clamp = (n: number, min: number, max: number): number => Math.min(Math.max(n, min), max);

/** The characters of a page the model reads, by the administrator's detail level. */
function excerptBudget(detailLevel: string, maxChars: number): number {
    if (detailLevel === 'basic') return Math.min(700, maxChars);
    return detailLevel === 'highly_detailed' ? Math.max(maxChars * 2, 4500) : maxChars;
}

/** The period a call limits its results to, when it names one the search knows. */
const periodOf = (recency: unknown): string | null => (typeof recency === 'string' && RECENCY_VALUES.includes(recency) ? recency : null);

/** The pages read per query: the administrator's stored number (1 to 5), else the default. */
const storedPagesOr = (stored: number): number => (stored ? clamp(stored, 1, 5) : defaultPages());
const storedDetail = (level: string | undefined): string => (level && DETAIL_LEVELS.includes(level) ? level : 'detailed');

/** The depth a call may still carry (a value pinned on an agent, a tier or a saved step). */
export interface DepthArgs { recency?: unknown; max_results?: unknown; fetch_top_n?: unknown; detail_level?: unknown }

export function searchSettings(args: DepthArgs | null | undefined, defaults: AgentSearchDefaults): SearchSettings {
    // The administrator's quick mode (snippets only) stays the administrator's choice; a call cannot ask for it.
    const isWebFast = defaults.mode === 'web_fast';
    const stored = (isWebFast ? defaults.web_fast : defaults.web) || {};
    const call = args || {};
    const mostResults = isWebFast ? 20 : 10;
    // A depth in the call only ever deepens the search: a pinned "10 results, 5 pages" is kept, a smaller one is not.
    const maxResults = Math.max(clamp(int(stored.max_results) || (isWebFast ? 10 : defaultResults()), 1, mostResults), clamp(int(call.max_results), 0, mostResults));
    const pages = Math.max(storedPagesOr(int(stored.fetch_top_n)), clamp(int(call.fetch_top_n), 0, 5));
    const detailLevel = call.detail_level === 'highly_detailed' ? 'highly_detailed' : storedDetail(stored.detail_level);
    const maxChars = int(stored.max_tokens_markdown) || (isWebFast ? 1500 : defaultPageChars());
    return {
        searchMode: isWebFast ? 'web_fast' : 'web', isWebFast, maxResults, fetchTopN: isWebFast ? 0 : pages, detailLevel,
        budget: excerptBudget(detailLevel, maxChars), recency: periodOf(call.recency),
    };
}

interface Featured { title?: string; text: string; url?: string }
export interface FormatHit {
    title: string; url: string; snippet?: string; content?: string; excerpt?: string; markdown?: string; score?: number;
    host?: string; date?: string; published?: string; siteName?: string; kind?: string; keptImage?: StoredImage;
}
/** One query of a call, searched: its hits, or why it has none. */
export interface QuerySearch {
    query: string;
    results: FormatHit[];
    /** The pages this query found that the result lists under another query of the same call. */
    also?: FormatHit[];
    serp?: { answer?: Featured | null; knowledge?: Featured | null; questions?: string[] } | null;
    knowledgeImage?: StoredImage | null;
    error?: string;
}

function resultLine(r: FormatHit): string {
    const facts = [r.siteName || r.host, r.published ? `published ${r.published}` : r.date, r.kind === 'pdf' ? 'PDF' : ''].filter(Boolean);
    const score = typeof r.score === 'number' ? ` (relevance: ${Math.round(Math.max(0, Math.min(1, r.score)) * 100)}%)` : '';
    return `${facts.length ? `*${facts.join(' · ')}*` : ''}${score}`;
}

/** What Google shows above the hits of a query: its direct answer and the knowledge panel. */
function featuredOf(s: QuerySearch): string[] {
    const featured: string[] = [];
    const answer = s.serp?.answer;
    if (answer) featured.push(`## Quick answer (Google)\n\n${answer.text}${answer.url ? `\n\nSource: [${answer.title || answer.url}](${answer.url})` : ''}`);
    const knowledge = s.serp?.knowledge;
    if (knowledge) {
        const image = s.knowledgeImage ? `\n\n${imageLine(s.knowledgeImage)}` : '';
        featured.push(`## ${knowledge.title || 'Knowledge panel'} (Google knowledge panel)\n\n${knowledge.text}${knowledge.url ? `\n\nSource: ${knowledge.url}` : ''}${image}`);
    }
    return featured;
}

/** The part of the result for one query; its hits are numbered from `first`. */
function queryBlock(s: QuerySearch, first: number, budget: number, heading: string): string {
    const featured = featuredOf(s);
    if (!s.results.length) {
        if (s.error) return `${heading}This search failed: ${s.error}`;
        if (!s.also?.length) return `${heading}No results for this query.`;
        return `${heading}${featured.length ? `${featured.join('\n\n')}\n\n` : ''}The pages for this query are listed under the other searches.`;
    }
    const sections = s.results.map((r, i) => {
        const body = (r.markdown || r.excerpt || r.content || r.snippet || '').slice(0, Math.round(budget * 1.5));
        const line = resultLine(r);
        const image = r.keptImage ? `${imageLine(r.keptImage)}\n` : '';
        return `### [${first + i}. ${r.title}](${r.url})\n${line ? `${line}\n` : ''}${image}\n${body}`;
    });
    return `${heading}${featured.length ? `${featured.join('\n\n')}\n\n` : ''}---\n\n${sections.join('\n\n---\n\n')}`;
}

export function formatResults({ searches, settings, today }: {
    searches: QuerySearch[]; settings: { searchMode: string; budget: number; recency?: string | null }; today: string;
}): string {
    const all = searches.flatMap((s) => s.results);
    const head = [`**Mode:** ${settings.searchMode} (cloud)`, `**Results:** ${all.length}`, `**Searched:** ${today}`];
    if (settings.recency) head.push(`**Period:** ${RECENCY_LABELS[settings.recency]}`);
    const several = searches.length > 1;
    let first = 1;
    const blocks = searches.map((s, i) => {
        const block = queryBlock(s, first, settings.budget, several ? `## Search ${i + 1}: "${s.query}"\n\n` : '');
        first += s.results.length;
        return block;
    });
    const sourcesList = all.map((r, i) => `[${i + 1}] [${r.title}](${r.url})`).join('\n');
    const questions = [...new Set(searches.flatMap((s) => s.serp?.questions || []))];
    const related = questions.length ? `\n\n**People also ask:** ${questions.join(' · ')}` : '';
    const images = searches.some((s) => s.knowledgeImage) || all.some((r) => r.keptImage) ? `\n\n> ${IMAGE_USE_NOTE}` : '';
    return `# Search Results for: ${searches.map((s) => `"${s.query}"`).join(', ')}
${head.join(' | ')}

${blocks.join('\n\n')}

---

## Sources
${sourcesList}${related}

> **IMPORTANT:** ${CITATION_NOTE} Mind the dates: a result without a recent date may be out of date.${images}`;
}

export function noResults(queries: string[], searchMode: string): Record<string, unknown> {
    return {
        error: `Search returned 0 results for ${queries.map((q) => `"${q}"`).join(', ')}.`,
        noResults: true,
        hint: 'Try a shorter or differently-worded query, or report that current information could not be retrieved. Do NOT fabricate sources.',
        results_count: 0,
        query: queries.join(', '),
        mode_used: searchMode,
    };
}
