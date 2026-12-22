/** Read-only documentation lookup for setup. One provider search, with a
 * server-built query, without an LLM tool loop or a user-supplied address. */
import { createRequire } from 'node:module';
import type { RemoteEntry } from '../../shared/mcp/catalog.mts';
import type { GuideReply, GuideTopic } from '../../shared/mcp/guide.mts';
import type { WebSearchSource } from '../../core/webSearch/searchCard.mts';
import { appEvidence } from '../../shared/mcp/apps.mts';

const nodeRequire = createRequire(import.meta.url);
type Session = import('express').Request['session'];
export interface Caller { userId: string; orgId: string; session?: Session; member: boolean }
export type Evidence = Pick<GuideReply, 'web' | 'sources'> & { snippets: string[] };
export const noSources = (web: GuideReply['web']): Evidence => ({ web, sources: [], snippets: [] });
type Web = typeof import('../ai/automationBuilder/webResearch.js');
type Gate = ReturnType<typeof import('../../core/privacy/toolPiiGate.js').toolLoopGate>;
interface SearchDeps {
    resolve: Web['resolveWebResearch'];
    run: Web['runWebResearchTool'];
    gate: (who: Caller, model: string) => Promise<Gate>;
}

function searchDeps(): SearchDeps {
    const web = nodeRequire('../ai/automationBuilder/webResearch.js') as Web;
    return {
        resolve: web.resolveWebResearch,
        run: web.runWebResearchTool,
        async gate({ orgId, userId }, model) {
            const { toolLoopGate, resolveToolShield } = nodeRequire('../../core/privacy/toolPiiGate.js') as typeof import('../../core/privacy/toolPiiGate.js');
            const { resolveShieldFor } = nodeRequire('../../core/privacy/orgShield.js') as typeof import('../../core/privacy/orgShield.js');
            return toolLoopGate({
                shield: () => resolveToolShield(() => resolveShieldFor({ orgId, userId }), 'McpSetup'), tag: 'McpSetup',
                audit: fields => (nodeRequire('../../stores/guardrailEventStore.js') as typeof import('../../stores/guardrailEventStore.js')).logGuardrailEvent({
                    organization_id: orgId, user_id: userId, ...fields, source: 'mcp_setup', model,
                }),
            });
        },
    };
}

const terms: Record<GuideTopic, string> = {
    connect: 'setup connection', key: 'authentication API key permissions', tools: 'available tools read only',
    access: 'permissions access', problem: 'setup troubleshooting authentication', use: 'examples',
    apps: 'MCP Apps interactive views', choose: 'getting started',
};

function safeDocsUrl(value: string) {
    // GitHub encodes package scopes (@n8n) as %40. Other escaped path
    // separators, dot segments and double encoding are not accepted.
    if (!value || value.length > 1500 || /[\\\s]|%(?!40)/u.test(value)) return null;
    try { return new URL(value); } catch { return null; }
}

// Many docs hosts also serve arbitrary repositories, issues, profiles and
// redirects. Accept only the reviewed path or its children. GitHub searches
// can also match the same vendor's README and docs on its default branch.
export function officialSource(value: string, page: URL): string | null {
    const url = safeDocsUrl(value);
    if (!url || url.protocol !== 'https:' || url.origin !== page.origin || url.username || url.password || url.search) return null;
    const path = url.pathname.replace(/\/$/, '').replace(/\.md$/, '');
    const allowed = page.pathname.replace(/\/$/, '').replace(/\.md$/, '');
    if (path !== allowed) {
        if (page.hostname === 'github.com') {
            const repo = allowed.split('/').slice(0, 3).join('/');
            if (!path.startsWith(repo + '/') || !/^(?:blob|tree)\/(?:main|master)\/(?:README|docs(?:\/.*)?)$/i.test(path.slice(repo.length + 1))) return null;
        } else if (!allowed || !path.startsWith(allowed + '/')) return null;
    }
    url.hash = '';
    return url.href;
}

function sourceList(rows: WebSearchSource[], page: URL) {
    const accepted = new Map<string, { title: string; snippet: string }>();
    for (const row of rows.slice(0, 25)) {
        const url = officialSource(row.url, page);
        const snippet = row.snippet?.trim().slice(0, 300);
        if (!url || !snippet || accepted.has(url)) continue;
        accepted.set(url, { title: row.title.trim().slice(0, 110) || page.hostname, snippet });
        if (accepted.size === 3) break;
    }
    return accepted;
}

export async function research(who: Caller, entry: RemoteEntry, topic: GuideTopic, modelId: string, deps = searchDeps()): Promise<Evidence> {
    try {
        const { orgId, userId, session } = who;
        // Never set the admin override for a help request.
        const permission = await deps.resolve({ requested: true, userId, orgId, session, isAdmin: false });
        if (!permission.offered) return noSources(permission.reason === 'not_permitted' ? 'blocked' : 'unavailable');
        const gate = await deps.gate(who, modelId);
        const url = new URL((topic === 'apps' && appEvidence(entry.id)?.source) || entry.docsUrl);
        const scope = url.hostname === 'github.com' ? url.pathname.split('/').slice(0, 3).join('/') : url.pathname;
        const query = 'site:' + url.hostname + scope + ' ' + entry.name + ' MCP ' + terms[topic];
        const rows: WebSearchSource[] = [];
        const { modelText } = await deps.run('agent_search', { query, mode: 'web_fast' }, {
            research: permission, gate, ids: { userId, orgId, modelId, automationId: null }, source: 'mcp_setup',
            onResults: card => { rows.push(...card.sources.slice(0, 25)); },
        });
        if (modelText === null) return noSources('unavailable');
        const docs = noSources('none');
        for (const [link, item] of sourceList(rows, url)) {
            const text = await gate.forModel(item.snippet, 'agent_search');
            if (typeof text !== 'string' || !text.trim()) continue;
            docs.snippets.push(text.slice(0, 300));
            docs.sources.push({ url: link, title: item.title });
        }
        if (docs.sources.length) docs.web = 'used';
        return docs;
    } catch {
        // A search outage must never hide the local instructions.
        return noSources('unavailable');
    }
}
