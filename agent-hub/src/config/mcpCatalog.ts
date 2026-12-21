/**
 * Only server administrators can run local processes. Remote services come
 * from the same reviewed data as the organisation picker. Accounts, headers
 * and access policy are still resolved by the server.
 */
import { REMOTE_CATALOG, type RemoteEntry } from '@/shared/mcp/catalog.mts';

export interface McpRegistryEntry {
    id: string;
    name: string;
    description: string;
    icon?: string;
    category: string;
    transport: 'stdio' | 'http';
    command?: string;
    args?: string[];
    bundled?: boolean;
    url?: string;
    configurable_url?: boolean;
    required_credentials?: { key: string; label: string }[];
    repository?: string;
    homepage?: string;
    verified?: boolean;
}

export interface McpCategory {
    id: string;
    label: string;
    icon: string;
}

function hosted(entry: RemoteEntry): McpRegistryEntry {
    const { id, name, description, category, url, selfHosted, docsUrl, repository, auth } = entry;
    const field = auth.credential;
    // The full Authorization value is entered only on a generic self-hosted
    // service. The server maps API_KEY to the reviewed vendor scheme.
    const key = selfHosted && auth.header === 'Authorization' ? 'AUTHORIZATION' : 'API_KEY';
    return {
        id, name, description, category, url, repository, homepage: docsUrl,
        transport: 'http', configurable_url: selfHosted, verified: !selfHosted,
        required_credentials: field ? [{ key, label: field.label }] : [],
    };
}

const local: McpRegistryEntry[] = [
    // The two packaged servers ship with Bee Flow.
    { id: 'soverin', name: 'Soverin', description: 'Soverin mail (soverin.nl) — search, read, send, flag, and move messages in your mailbox.', icon: '📬', category: 'communication', transport: 'stdio', command: 'node', args: ['mcpServers/soverin/index.mjs'], required_credentials: [{ key: 'SOVERIN_EMAIL', label: 'Soverin e-mail address' }, { key: 'SOVERIN_PASSWORD', label: 'Soverin password' }], homepage: 'https://soverin.nl', bundled: true, verified: true },
    { id: 'tuya', name: 'Tuya', description: 'Tuya / Smart Life smart home — list devices, read status, switch lights and plugs, and run scenes.', icon: '🏠', category: 'iot', transport: 'stdio', command: 'node', args: ['mcpServers/tuya/index.mjs'], required_credentials: [{ key: 'TUYA_ACCESS_ID', label: 'Tuya Access ID' }, { key: 'TUYA_ACCESS_SECRET', label: 'Tuya Access Secret' }, { key: 'TUYA_UID', label: 'Smart Life app account UID' }, { key: 'TUYA_REGION', label: 'Data center (eu / weu / us / cn / in)' }], homepage: 'https://developer.tuya.com', bundled: true, verified: true },

    // Pin downloads to reviewed versions. Confirm the full command before running.
    { id: 'cloudinary', name: 'Cloudinary', description: 'Browse image collections and inspect asset details.', category: 'visual',
        transport: 'stdio', command: 'npx', args: ['-y', '@cloudinary/mcp@0.1.4', 'start'],
        required_credentials: [{ key: 'CLOUDINARY_CLOUD_NAME', label: 'Cloud name' }, { key: 'CLOUDINARY_API_KEY', label: 'API key' }, { key: 'CLOUDINARY_API_SECRET', label: 'API secret' }],
        repository: 'https://github.com/cloudinary/mcp', verified: true },
    { id: 'playwright', name: 'Playwright', description: 'Test websites in an isolated browser session.', category: 'development',
        transport: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@0.0.88', '--isolated'],
        repository: 'https://github.com/microsoft/playwright-mcp', verified: true },
    { id: 'chrome_devtools', name: 'Chrome DevTools', description: 'Inspect and measure web pages in a separate Chrome session.', category: 'development',
        transport: 'stdio', command: 'npx', args: ['-y', 'chrome-devtools-mcp@1.17.0', '--isolated', '--no-usage-statistics'],
        repository: 'https://github.com/ChromeDevTools/chrome-devtools-mcp', verified: true },
    { id: 'repomix', name: 'Repomix', description: 'Prepare selected project files for code review.', category: 'development',
        transport: 'stdio', command: 'npx', args: ['-y', 'repomix@1.19.0', '--mcp'],
        repository: 'https://github.com/yamadashy/repomix', verified: true },
    { id: 'npm_search', name: 'NPM Search', description: 'Find packages and read their details.', category: 'development',
        transport: 'stdio', command: 'npx', args: ['-y', 'npm-search-mcp-server@0.1.1'],
        repository: 'https://github.com/btwiuse/npm-search-mcp-server' },
    { id: 'shopify', name: 'Shopify Dev', description: 'Look up Shopify developer guides and validate queries.', category: 'development',
        transport: 'stdio', command: 'npx', args: ['-y', '@shopify/dev-mcp@1.19.8'],
        repository: 'https://www.npmjs.com/package/@shopify/dev-mcp', verified: true },
    { id: 'brave_search', name: 'Brave Search', description: 'Find websites, images and local results.', category: 'search',
        transport: 'stdio', command: 'npx', args: ['-y', '@brave/brave-search-mcp-server@2.2.0'],
        required_credentials: [{ key: 'BRAVE_API_KEY', label: 'Brave Search API key' }],
        repository: 'https://github.com/brave/brave-search-mcp-server', verified: true },
    { id: 'notion', name: 'Notion', description: 'Search and edit the pages explicitly shared with your Notion connection.', category: 'productivity',
        transport: 'stdio', command: 'npx', args: ['-y', '@notionhq/notion-mcp-server@2.7.0'],
        required_credentials: [{ key: 'NOTION_TOKEN', label: 'Notion integration token' }],
        repository: 'https://github.com/makenotion/notion-mcp-server', verified: true },
    { id: 'todoist', name: 'Todoist', description: 'Find tasks and keep project lists up to date.', category: 'productivity',
        transport: 'stdio', command: 'npx', args: ['-y', '-p', '@todoist/mcp@26.1.0', 'todoist-mcp'],
        required_credentials: [{ key: 'TODOIST_API_KEY', label: 'Todoist API token' }],
        repository: 'https://github.com/todoist/todoist-mcp', verified: true },
    { id: 'monday', name: 'monday.com', description: 'Look up boards, tasks and status updates with read access.', category: 'productivity',
        transport: 'stdio', command: 'npx', args: ['-y', '@mondaydotcomorg/monday-api-mcp@3.3.1', '--read-only'],
        required_credentials: [{ key: 'MONDAY_TOKEN', label: 'monday.com API token' }],
        repository: 'https://github.com/mondaycom/mcp', verified: true },
    { id: 'mongodb', name: 'MongoDB', description: 'Explore collections and documents with read access.', category: 'data',
        transport: 'stdio', command: 'npx', args: ['-y', 'mongodb-mcp-server@3.6.0', '--readOnly'],
        required_credentials: [{ key: 'MDB_MCP_CONNECTION_STRING', label: 'MongoDB connection string' }],
        repository: 'https://github.com/mongodb-js/mongodb-mcp-server', verified: true },
    { id: 'dataforseo', name: 'DataForSEO', description: 'Explore search trends, keyword rankings and backlinks.', category: 'seo',
        transport: 'stdio', command: 'npx', args: ['-y', 'dataforseo-mcp-server@3.1.6'],
        required_credentials: [{ key: 'DATAFORSEO_LOGIN', label: 'DataForSEO API login' }, { key: 'DATAFORSEO_PASSWORD', label: 'DataForSEO API password' }],
        repository: 'https://github.com/dataforseo/mcp-server-typescript', verified: true },
    { id: 'sequential_thinking', name: 'Sequential Thinking', description: 'Work through a question in small, revisable steps.', category: 'ai',
        transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking@2.2.2'],
        repository: 'https://github.com/modelcontextprotocol/servers', verified: true },
    { id: 'everything', name: 'MCP Everything', description: 'Test MCP features with the reference demonstration server.', category: 'ai',
        transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-everything@2.5.0'],
        repository: 'https://github.com/modelcontextprotocol/servers', verified: true },
    { id: 'gitlab', name: 'GitLab', description: 'Explore projects, merge requests and pipelines.', category: 'development',
        transport: 'stdio', command: 'npx', args: ['-y', '-p', '@zereight/mcp-gitlab@3.4.2', 'zereight-mcp-gitlab'],
        required_credentials: [{ key: 'GITLAB_PERSONAL_ACCESS_TOKEN', label: 'GitLab personal access token' }, { key: 'GITLAB_API_URL', label: 'GitLab API URL' }],
        repository: 'https://github.com/zereight/gitlab-mcp' },
    { id: 'jira', name: 'Jira', description: 'Manage project issues and sprints.', category: 'productivity',
        transport: 'stdio', command: 'npx', args: ['-y', '@aashari/mcp-server-atlassian-jira@3.3.0'],
        required_credentials: [{ key: 'ATLASSIAN_SITE_NAME', label: 'Atlassian site name' }, { key: 'ATLASSIAN_USER_EMAIL', label: 'Atlassian email' }, { key: 'ATLASSIAN_API_TOKEN', label: 'Atlassian API token' }],
        repository: 'https://github.com/aashari/mcp-server-atlassian-jira' },
    { id: 'confluence', name: 'Confluence', description: 'Read and update pages and spaces.', category: 'productivity',
        transport: 'stdio', command: 'npx', args: ['-y', '@aashari/mcp-server-atlassian-confluence@3.3.0'],
        required_credentials: [{ key: 'ATLASSIAN_SITE_NAME', label: 'Atlassian site name' }, { key: 'ATLASSIAN_USER_EMAIL', label: 'Atlassian email' }, { key: 'ATLASSIAN_API_TOKEN', label: 'Atlassian API token' }],
        repository: 'https://github.com/aashari/mcp-server-atlassian-confluence' },
    { id: 'bitbucket', name: 'Bitbucket', description: 'Review repositories and pull requests.', category: 'development',
        transport: 'stdio', command: 'npx', args: ['-y', '@aashari/mcp-server-atlassian-bitbucket@3.1.0'],
        required_credentials: [{ key: 'ATLASSIAN_SITE_NAME', label: 'Atlassian site name' }, { key: 'ATLASSIAN_USER_EMAIL', label: 'Atlassian email' }, { key: 'ATLASSIAN_API_TOKEN', label: 'Atlassian API token' }],
        repository: 'https://github.com/aashari/mcp-server-atlassian-bitbucket' },
    { id: 'discord', name: 'Discord', description: 'Manage messages and channels with your own bot.', category: 'communication',
        transport: 'stdio', command: 'npx', args: ['-y', '@scarecr0w12/discord-mcp@1.0.5', '--stdio'],
        required_credentials: [{ key: 'DISCORD_BOT_TOKEN', label: 'Discord bot token' }],
        repository: 'https://github.com/scarecr0w12/discord-mcp' },
    { id: 'semrush', name: 'Semrush', description: 'Look up keywords and compare websites.', category: 'seo',
        transport: 'stdio', command: 'npx', args: ['-y', 'semrush-mcp@0.1.5'],
        required_credentials: [{ key: 'SEMRUSH_API_KEY', label: 'Semrush API key' }],
        repository: 'https://github.com/superseoworld/semrush-mcp' },
];

// Browser sign-in is per member and belongs to the organisation wizard.
export const MCP_REGISTRY: McpRegistryEntry[] = [...REMOTE_CATALOG.filter(e => !e.auth.signIn).map(hosted), ...local];

export const CATEGORIES: McpCategory[] = [
    { id: 'all', label: 'All', icon: '🔮' },
    { id: 'development', label: 'Development', icon: '💻' },
    { id: 'communication', label: 'Communication', icon: '💬' },
    { id: 'productivity', label: 'Productivity', icon: '📋' },
    { id: 'data', label: 'Data', icon: '🗄️' },
    { id: 'search', label: 'Search & Web', icon: '🔍' },
    { id: 'maps', label: 'Maps & travel', icon: '📍' },
    { id: 'visual', label: 'Diagrams', icon: '📐' },
    { id: 'docs', label: 'Documentation', icon: '📖' },
    { id: 'automation', label: 'Automation', icon: '⚙️' },
    { id: 'observability', label: 'Monitoring', icon: '📊' },
    { id: 'payments', label: 'Payments', icon: '💳' },
    { id: 'ai', label: 'AI & Tools', icon: '🤖' },
    { id: 'seo', label: 'SEO & Marketing', icon: '📈' },
    { id: 'iot', label: 'Smart home', icon: '🏠' },
];
