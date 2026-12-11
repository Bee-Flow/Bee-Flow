/**
 * The tools a researcher of an Investigate run may call: a read-only subset of the turn's own tool stack.
 *
 * The turn's stack (turn.directChatTools) already reflects the composer switches, web search on or off, the org's
 * search-on-upload policy and progressive disclosure. From it a tool is kept when it only reads: not a side effect
 * by the automation runner's fail-closed list (core/automationModel/sideEffectCall.mts), or one of EXTRA_READS.
 * Unknown, MCP and n8n tools fall out because that list fails closed. Never kept: ask_user, every show_* card, the
 * browser and the screenshot, load_tools, view_image, and anything that generates or creates.
 *
 * Every call still goes through direct chat's tool executor with its gates (Web Search Guard, Privacy Shield tool
 * block lists, the offered-tool gate), see researchWorker.mts.
 */

import { createRequire } from 'node:module';
import type { ResearchActivityKind, ResearchSourceKind } from './researchSnapshot.mts';
import type { ResearchTurn, ToolDef } from './researchRun.mts';

const nodeRequire = createRequire(import.meta.url);
const { isSideEffectCall } = nodeRequire('../../../../core/automationModel/sideEffectCall.mts') as { isSideEffectCall: (n: unknown, a: Record<string, unknown> | null) => boolean };

export interface ResearchToolSet { bySource: Record<ResearchSourceKind, ToolDef[]>; available: ResearchSourceKind[]; summary: string }

export const MAX_RESEARCH_TOOLS = 64;
const EXTRA_READS = new Set(['read_file', 'read_attachment']);
const DENY = new Set(['ask_user', 'web_screenshot', 'browse_web', 'load_tools', 'view_image']);
const WEB = new Set(['agent_search', 'read_url']);
const LABEL_MAX = 140;

export function toolName(t: ToolDef | null | undefined): string {
    return String(t?.function?.name || t?.name || '');
}

// The webpage builder's own pages and databases are what the person builds, not a source to look things up in.
function denied(name: string): boolean {
    return DENY.has(name) || name.startsWith('show_') || name.startsWith('generate_') || name.startsWith('create_')
        || name.startsWith('webpage');
}

/** A tool a researcher may call. */
export function isResearchTool(name: string): boolean {
    if (!name || denied(name)) return false;
    return EXTRA_READS.has(name) || !isSideEffectCall(name, {});
}

/** The tool without the internal fields the stack carries (_mcp, _n8n). */
function cleanTool(t: ToolDef): ToolDef {
    const { _mcp: _m, _n8n: _n, ...clean } = t as ToolDef & { _mcp?: unknown; _n8n?: unknown };
    return clean;
}

function hasAttachments(turn: ResearchTurn): boolean {
    const a = turn.persistedAttachments ?? turn.attachments;
    return Array.isArray(a) && a.length > 0;
}

function summaryOf(bySource: Record<ResearchSourceKind, ToolDef[]>, available: ResearchSourceKind[], filesAttached: boolean): string {
    const lines: string[] = [];
    if (available.includes('web')) lines.push(`web: ${bySource.web.map(toolName).join(', ')}`);
    else lines.push('web: not available (web search is switched off for this message)');
    if (available.includes('internal')) lines.push(`internal: ${bySource.internal.map(toolName).join(', ')}`);
    if (available.includes('files')) {
        const names = bySource.files.map(toolName);
        lines.push(`files: ${names.length > 0 ? names.join(', ') : ''}${filesAttached ? `${names.length > 0 ? '; ' : ''}the files attached to the newest message` : ''}`);
    }
    return lines.join('\n');
}

export function researchToolSet(turn: ResearchTurn): ResearchToolSet {
    const kept = (turn.directChatTools || [])
        .map(cleanTool)
        .filter((t) => isResearchTool(toolName(t)));
    return toolSetOf(kept, hasAttachments(turn));
}

/**
 * A tool set from tools a host already chose as read-only: web search and read_url are `web`, read_file and
 * read_attachment `files`, the rest `internal`. `filesAttached`: the newest message carries files the researchers
 * may read from it. An App Studio step hands its own closed-over tools here (usecases/ai/appStudioInvestigate/appInvestigate.mts).
 */
export function toolSetOf(tools: readonly ToolDef[], filesAttached: boolean): ResearchToolSet {
    const kept = [...tools]
        .sort((a, b) => toolName(a).localeCompare(toolName(b)))
        .slice(0, MAX_RESEARCH_TOOLS);
    const bySource: Record<ResearchSourceKind, ToolDef[]> = { web: [], internal: [], files: [] };
    for (const t of kept) {
        const name = toolName(t);
        if (WEB.has(name)) bySource.web.push(t);
        else if (EXTRA_READS.has(name)) bySource.files.push(t);
        else bySource.internal.push(t);
    }
    const available: ResearchSourceKind[] = [];
    if (bySource.web.length > 0) available.push('web');
    if (bySource.internal.length > 0) available.push('internal');
    if (bySource.files.length > 0 || filesAttached) available.push('files');
    return { bySource, available, summary: summaryOf(bySource, available, filesAttached) };
}

/** The tools of the sources a step may use. */
export function toolsForStep(set: ResearchToolSet, sources: readonly ResearchSourceKind[]): ToolDef[] {
    const out: ToolDef[] = [];
    for (const kind of ['web', 'internal', 'files'] as const) if (sources.includes(kind)) out.push(...set.bySource[kind]);
    return out;
}

const clip = (s: string): string => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1)}…` : s);

function firstString(args: Record<string, unknown>, keys: readonly string[]): string {
    for (const k of keys) {
        const v = args[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
    }
    for (const v of Object.values(args)) if (typeof v === 'string' && v.trim()) return v.trim();
    return '';
}

function searchLabel(args: Record<string, unknown>): string {
    const queries = Array.isArray(args.queries) ? args.queries.filter((q): q is string => typeof q === 'string') : [];
    if (queries.length > 0) return queries.join(' · ');
    return firstString(args, ['query', 'q']);
}

function urlLabel(raw: string): string {
    try {
        const u = new URL(raw);
        return `${u.host}${u.pathname === '/' ? '' : u.pathname}`;
    } catch {
        return raw;
    }
}

function asArgs(args: unknown): Record<string, unknown> {
    if (typeof args === 'string') {
        try { return asArgs(JSON.parse(args)); } catch { return {}; }
    }
    return args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
}

/** What a researcher's tool call looks like in the activity list: its kind and a short label (tokenised args). */
export function activityOf(name: string, rawArgs: unknown): { kind: ResearchActivityKind; label: string } {
    const args = asArgs(rawArgs);
    if (name === 'agent_search') return { kind: 'search', label: clip(searchLabel(args)) };
    if (name === 'read_url') return { kind: 'read', label: clip(urlLabel(firstString(args, ['url']))) };
    if (EXTRA_READS.has(name)) return { kind: 'file', label: clip(firstString(args, ['name', 'filename', 'file', 'path'])) };
    const first = firstString(args, ['query', 'path', 'subject', 'q', 'search']);
    return { kind: 'internal', label: clip(first ? `${name}: ${first}` : name) };
}
