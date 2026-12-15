/**
 * A model can propose a reference, never create a source. Use the provider's
 * structured cards (not links in page text or generated markdown), and only
 * accept a page directly from read_url after its URL appeared on a card.
 * Keep call details in the signed-in step result, never the run trace.
 */
import type { OnWebResults } from '../core/webSearch/searchCard.mts';
import { sourceId } from './aiSourceReport.mts';

type Obj = Record<string, unknown>;
type Source = { sourceId: string; url: string; title: string; status: 'listed' | 'read' };
type WebCall = {
    tool: string; at: string; executed: boolean; query?: string; url?: string;
    status: 'found' | 'read' | 'no_hits' | 'excluded' | 'failed';
    reason?: string; sources: Source[]; excludedSources: number;
};
export type WebReport = {
    status: 'disabled' | 'not_executed' | 'searched' | 'no_hits' | 'excluded' | 'failed';
    reason?: string; calls: WebCall[]; citations: string[]; rejectedCitations: number;
};
type Execute = (args: Obj, onResults: OnWebResults) => Promise<unknown>;
const MAX_TOOL_CALLS = 24;
const MAX_SOURCE_CHARS = 3500;
const sensitive = /token|secret|signature|session|api[-_]?key|password|credential|^auth|^sig$|^code$|^key$/i;

function address(raw: unknown): string | null {
    if (typeof raw !== 'string' || raw.length > 2048 || !URL.canParse(raw)) return null;
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if ([...url.searchParams.keys()].some((key) => sensitive.test(key))) return null;
    url.hash = '';
    return url.href;
}

function sourceOf(row: { url?: unknown; title?: unknown }, status: Source['status']): Source | null {
    const url = address(row.url);
    if (!url) return null;
    const title = typeof row.title === 'string' ? row.title.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    return { sourceId: sourceId('web', url), url, title, status };
}

export function publicQueries(value: unknown): string[] {
    const list = (Array.isArray(value) ? value : [value]).filter((s): s is string => typeof s === 'string');
    return [...new Set(list.map((s) => s.trim()).filter((s) => s && s.length <= 300))].slice(0, 6);
}

function argumentsOf(report: WebReport, call: WebCall, allowed: string[], args: Obj): Obj | null {
    if (call.tool === 'agent_search') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!allowed.includes(query) || args.queries !== undefined || args.mode === 'images') return null;
        call.query = query;
        return { query };
    }
    const url = address(args.url);
    if (!url || !report.calls.some((c) => c.sources.some((s) => s.url === url))) return null;
    call.url = url;
    return { url };
}

function objectOf(value: unknown): Obj {
    if (value && typeof value === 'object') return value as Obj;
    if (typeof value !== 'string' || !value.trimStart().startsWith('{')) return {};
    try { return JSON.parse(value) as Obj; } catch { return {}; }
}

function failureCode(error: unknown): string {
    if (typeof error !== 'string') return 'tool_failed';
    if (/timeout|did not respond/i.test(error)) return 'timeout';
    if (/private or internal/i.test(error)) return 'restricted_address';
    const http = /HTTP (\d{3})/.exec(error);
    return http ? 'http_' + http[1] : 'unreachable';
}

function interpret(call: WebCall, out: unknown): void {
    const obj = objectOf(out);
    if (obj.noResults || (obj.results_count === 0 && !obj.error)) {
        call.status = 'no_hits';
    } else if (obj.error || (typeof out === 'string' && out.startsWith('Search failed:'))) {
        call.status = 'failed';
        call.sources = [];
        call.reason = failureCode(obj.error ?? out);
    } else if (call.tool === 'read_url') {
        const page = sourceOf(obj, 'read');
        if (page) { call.status = 'read'; call.sources.push(page); }
        else { call.status = 'excluded'; call.reason = 'invalid_page'; }
    } else if (call.sources.length) {
        call.status = 'found';
    } else {
        call.status = 'no_hits';
        call.reason = call.excludedSources ? 'sources_excluded' : 'no_verified_sources';
    }
}

function captureSources(call: WebCall): OnWebResults {
    let chars = 0;
    return (card) => {
        for (const entry of card.sources) {
            const source = sourceOf(entry, 'listed');
            if (!source || chars + JSON.stringify(source).length > MAX_SOURCE_CHARS) { call.excludedSources++; continue; }
            chars += JSON.stringify(source).length;
            call.sources.push(source);
        }
    };
}

function settled(report: WebReport, call: WebCall) {
    if (report.calls.some((c) => c.status === 'found' || c.status === 'read')) report.status = 'searched';
    else if (report.calls.some((c) => c.status === 'failed')) report.status = 'failed';
    else if (report.calls.some((c) => c.status === 'no_hits')) report.status = 'no_hits';
    else report.status = 'excluded';
    return { status: call.status, ...(call.reason ? { reason: call.reason } : {}) };
}

export async function evidencedCall(report: WebReport, allowed: string[], name: string, args: Obj, run: Execute) {
    if (report.calls.length >= MAX_TOOL_CALLS) return { error: 'web_call_limit' };
    const call: WebCall = { tool: name, at: new Date().toISOString(), sources: [], excludedSources: 0, executed: false, status: 'excluded' };
    report.calls.push(call);
    const approved = argumentsOf(report, call, allowed, args);
    if (!approved) {
        call.reason = name === 'agent_search' ? 'query_not_selected' : 'url_not_returned';
        return settled(report, call);
    }
    call.executed = true;
    try {
        const out = await run(approved, captureSources(call));
        interpret(call, out);
        const summary = settled(report, call);
        if (!call.sources.length) return summary;
        return { ...summary, sources: call.sources, content: typeof out === 'string' ? out : JSON.stringify(out) };
    } catch {
        call.sources = [];
        call.status = 'failed';
        call.reason = 'tool_failed';
        return settled(report, call);
    }
}

function verifyText(text: string, report: WebReport, sources: Source[]): string {
    const reference = /\[web_[\w-]{1,80}\]|https?:\/\/[^\s<>"'\])]+|^web_[\w-]{1,80}$/gi;
    return text.replace(reference, (ref) => {
        const id = ref.startsWith('[') ? ref.slice(1, -1) : ref;
        const url = address(id);
        const source = sources.find((s) => s.sourceId === id || s.url === url);
        if (!source) {
            report.rejectedCitations++;
            return '';
        }
        if (!report.citations.includes(source.sourceId)) report.citations.push(source.sourceId);
        return url ? source.url : ref;
    });
}

/** Apply before HTML conversion and before an extraction writes any generated fields. */
export function verifiedAnswer<T>(value: T, report?: WebReport): T {
    if (!report || report.status === 'disabled') return value;
    const web = report;
    const sources = web.calls.flatMap((c) => c.sources);
    function verify(v: unknown): unknown {
        if (typeof v === 'string') return verifyText(v, web, sources);
        if (Array.isArray(v)) return v.map(verify);
        if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, field]) => [k, verify(field)]));
        return v;
    }
    return verify(value) as T;
}
