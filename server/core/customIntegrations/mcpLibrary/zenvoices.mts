import { isZenvoicesUrl } from '../../../shared/mcp/catalog.mts';

// Reviewed against https://help.zenvoices.com/en/articles/17748155.
// A server hint alone cannot authorise an unattended call. In particular,
// select_company changes the account's current company across requests.
const lookups = new Set([
    'whoami', 'companies_get', 'archive_transactions_search', 'archive_documents_search',
    'transaction_get', 'transactions_for_authorisation_get', 'inbox_documents_list',
    'air_operation_result_get', 'air_models_list', 'air_custom_recognition_fields_list',
    'automation_rules_search', 'automation_rules_get_details', 'accounts_search', 'accounts_get_details',
    'companies_status_get', 'companies_performance_get', 'company_performance_details_get',
]);

interface Installation {
    kind?: string;
    status?: string;
    lendMode?: string | null;
    activatedDefinition?: {
        meta?: { source?: string; catalogId?: string };
        mcp?: {
            url?: string; authStyle?: string; valueTemplate?: string; toolAllowList?: string[];
            discoveredTools?: { name: string; readOnly?: boolean | null; destructive?: boolean | null }[];
        };
    } | null;
    toolsCache?: { function?: { name?: string }; _cint?: { rawName?: string } }[];
}

export function zenvoicesEndpoint(row: Installation) {
    const d = row.activatedDefinition;
    const mcp = d?.mcp;
    if (row.kind !== 'mcp_remote' || row.status !== 'active' || row.lendMode !== 'byo'
        || d?.meta?.source !== 'mcp_library' || d.meta.catalogId !== 'zenvoices'
        || mcp?.authStyle !== 'bearer' || mcp.valueTemplate !== 'Bearer {{credential.token}}'
        || !mcp.url || !isZenvoicesUrl(mcp.url)) return null;
    return mcp.url;
}

/** Resolve through the same frozen cache as dispatch, never a caller's tool label or a draft. */
export function zenvoicesLookup(row: Installation, name: string) {
    if (!zenvoicesEndpoint(row)) return false;
    const raw = row.toolsCache?.find(tool => tool?.function?.name === name)?._cint?.rawName;
    const mcp = row.activatedDefinition?.mcp;
    if (!raw || !lookups.has(raw) || !mcp?.toolAllowList?.includes(raw)) return false;
    const tool = mcp.discoveredTools?.find(t => t.name === raw);
    return !!tool && tool.readOnly !== false && tool.destructive !== true;
}

/** Only the server-resolved tool definition can carry this classification. */
export function zenvoicesAction(tool: unknown): 'lookup' | 'interactive' | null {
    const owner = (tool as { _custom?: { catalogId?: string; lookup?: boolean } } | null)?._custom;
    if (owner?.catalogId !== 'zenvoices') return null;
    return owner.lookup === true ? 'lookup' : 'interactive';
}
