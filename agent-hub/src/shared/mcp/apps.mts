/**
 * Evidence for the exact catalogue service, reviewed 2026-12-21.
 * Linked = a tool advertised a ui:// URI and resources/read returned the MCP
 * App MIME type. Resources = only a UI resource was found. Documented = the
 * publisher describes the feature, which can depend on deployment or plan.
 * Absence of an entry never implies that the service cannot offer apps.
 * Keep raw resource URIs, user-specific actions and tenant data off this list.
 */
export interface AppEvidence {
    kind: 'linked' | 'resources' | 'documented';
    source: string;
}

const sources = new Map<string, AppEvidence>([
    ['coingecko_apps', { kind: 'linked', source: 'https://claude.com/marketplace/plugins/coingecko' }],
    ['drawio', { kind: 'linked', source: 'https://github.com/jgraph/drawio-mcp/tree/main/mcp-app-server' }],
    ['etherscan', { kind: 'linked', source: 'https://docs.etherscan.io/build-with-ai/mcp#tools' }],
    ['excalidraw', { kind: 'linked', source: 'https://github.com/excalidraw/excalidraw-mcp' }],
    ['mermaid', { kind: 'linked', source: 'https://mermaid.ai/docs/ai/mcp-apps-server/v2' }],
    ['svelte', { kind: 'linked', source: 'https://github.com/sveltejs/ai-tools/blob/main/packages/mcp-server/src/mcp/handlers/tools/playground-link.ts' }],
    ['tomorrow', { kind: 'linked', source: 'https://docs.tomorrow.io/reference/mcp-app' }],
    ['firecrawl', { kind: 'resources', source: 'https://docs.firecrawl.dev/mcp-server/keyless' }],
    ['apify', { kind: 'documented', source: 'https://github.com/apify/apify-mcp-server#ui-mode-configuration' }],
    ['cloudflare', { kind: 'documented', source: 'https://github.com/cloudflare/mcp/blob/main/docs/mcp-apps.md' }],
    ['cloudinary', { kind: 'documented', source: 'https://github.com/cloudinary/mcp#mcp-apps' }],
    ['context7_admin', { kind: 'documented', source: 'https://github.com/upstash/context7/blob/master/docs/howto/admin-mcp.mdx#console' }],
    ['github', { kind: 'documented', source: 'https://github.com/github/github-mcp-server/blob/main/docs/server-configuration.md#mcp-apps' }],
    ['grafana', { kind: 'documented', source: 'https://github.com/grafana/mcp-grafana/blob/main/docs/mcp-apps.md' }],
    ['huggingface', { kind: 'documented', source: 'https://github.com/huggingface/hf-mcp-server/blob/main/packages/app/src/server/utils/proxy-apps.ts' }],
    ['mapbox', { kind: 'documented', source: 'https://github.com/mapbox/mcp-server/blob/main/servers/mcp-server/docs/mcp-ui.md' }],
    ['n8n', { kind: 'documented', source: 'https://github.com/n8n-io/n8n/tree/master/packages/%40n8n/mcp-apps' }],
    ['posthog', { kind: 'documented', source: 'https://posthog.com/docs/model-context-protocol/faq#choosing-a-tool-mode' }],
    ['sentry', { kind: 'documented', source: 'https://github.com/getsentry/toolkit/blob/main/design/mcp-apps.md' }],
    ['supabase', { kind: 'documented', source: 'https://github.com/supabase/mcp/blob/main/packages/mcp-server-supabase/src/apps/index.ts' }],
    ['todoist', { kind: 'documented', source: 'https://github.com/todoist/todoist-mcp/blob/main/docs/mcp-apps.md' }],
    ['tomtom', { kind: 'documented', source: 'https://docs.tomtom.com/tomtom-maps-mcp/documentation/interactive-maps' }],
]);

export function appEvidence(id: string | null | undefined): AppEvidence | undefined {
    return id ? sources.get(id) : undefined;
}
