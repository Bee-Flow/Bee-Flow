import type { McpTool } from '@/api/queries/mcpLibrary';
import type { TranslateFn } from '@/hooks/useTranslation';

// Only name the exact service/action combinations reviewed in the directory.
// A custom server can advertise the same names. Its description and original
// identifier remain visible, and the permission hints still come from the tool.
const titles = new Map<string, (t: TranslateFn) => string>([
    ['drawio/create_diagram', t => t('mcp_setup.action.create_diagram', 'Show a diagram')],
    ['drawio/create_semantic_diagram', t => t('mcp_setup.action.create_semantic_diagram', 'Build a diagram from related items')],
    ['excalidraw/create_view', t => t('mcp_setup.action.create_view', 'Show a sketch')],
    ['mermaid/display_mermaid', t => t('mcp_setup.action.display_mermaid', 'Show a Mermaid diagram')],
    ['mermaid/list_personal_diagrams', t => t('mcp_setup.action.list_personal_diagrams', 'Show your saved diagrams')],
    ['tomorrow/tio_mcp_apps_show_upcoming', t => t('mcp_setup.action.tio_mcp_apps_show_upcoming', 'Show the weather forecast')],
    ['tomorrow/tio_mcp_apps_show_summary', t => t('mcp_setup.action.tio_mcp_apps_show_summary', 'Summarise the weather')],
    ['tomorrow/tio_mcp_apps_show_current_6', t => t('mcp_setup.action.tio_mcp_apps_show_current_6', 'Show current weather conditions')],
    ['tomorrow/tio_mcp_apps_show_aqi_mini', t => t('mcp_setup.action.tio_mcp_apps_show_aqi_mini', 'Summarise air quality')],
    ['tomorrow/tio_mcp_apps_show_aqi_6', t => t('mcp_setup.action.tio_mcp_apps_show_aqi_6', 'Show air quality in detail')],
    ['tomorrow/tio_mcp_apps_show_aqi_pollen', t => t('mcp_setup.action.tio_mcp_apps_show_aqi_pollen', 'Show pollen levels')],
    ['tomorrow/tio_mcp_apps_show_aqi_pollutant', t => t('mcp_setup.action.tio_mcp_apps_show_aqi_pollutant', 'Show air pollutants')],
    ['tomorrow/tio_mcp_apps_show_fire', t => t('mcp_setup.action.tio_mcp_apps_show_fire', 'Show wildfire information')],
    ['coingecko_apps/get-coin-markets', t => t('mcp_setup.action.get_coin_markets', 'Show cryptocurrency markets')],
    ['coingecko_apps/compare-coins', t => t('mcp_setup.action.compare_coins', 'Compare cryptocurrencies')],
    ['etherscan/render_etherscan_widget', t => t('mcp_setup.action.render_etherscan_widget', 'Show Ethereum data')],
    ['svelte/playground-link', t => t('mcp_setup.action.playground_link', 'Open a Svelte example')],
]);

export function actionTitle(t: TranslateFn, catalogId: string | null | undefined, tool: McpTool) {
    return (tool.hasApp && catalogId && titles.get(`${catalogId}/${tool.name}`)?.(t)) || tool.title;
}
