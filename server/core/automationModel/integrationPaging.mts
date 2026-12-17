/** Only reads with the offset/count/total contract may be repeated by the runner. */
const offsetReads = new Set([
    'nmbrs_list_employees',
    'nmbrs_list_company_employments',
    'nmbrs_list_company_lease_cars',
    'nmbrs_list_company_svw_settings',
    'nmbrs_list_company_runs',
    'nmbrs_list_company_personal_info',
    'nmbrs_list_company_contracts',
    'nmbrs_list_company_salaries',
    'nmbrs_list_company_wage_components',
    'nmbrs_get_company_run_payslips',
]);

export function supportsPagination(tool: unknown): boolean {
    return typeof tool === 'string' && offsetReads.has(tool);
}

type Step = { pagination?: unknown; tool?: unknown; inputs?: Record<string, unknown>; askOnce?: unknown };

function startsAtZero(offset: unknown): boolean {
    if (offset === undefined || offset === 0 || offset === '0') return true;
    if (!offset || typeof offset !== 'object') return false;
    const binding = offset as { kind?: string; value?: unknown };
    return binding.kind === 'literal' && (binding.value === 0 || binding.value === '0');
}

/** Same check for add, patch, activation and execution (including imported definitions). */
export function paginationError(step: Step): string | null {
    if (step.pagination == null) return null;
    if (step.pagination !== 'all') return 'Use pagination "all" or omit it to read a single page.';
    if (!supportsPagination(step.tool)) return 'This tool does not support automatic pagination.';
    if (!startsAtZero(step.inputs?.offset)) return 'Automatic pagination starts at zero. Remove the offset input.';
    if (step.askOnce) return 'Remove askOnce to avoid combining pages from different cached reads.';
    return null;
}
