// @typecheck strict
'use strict';

// Per-company bulk reads for NMBRS, over SOAP and REST: one call per company
// instead of one per employee. Tool definitions, validation, privacy filtering
// and execution live here; the transports (soapRequest, the REST readers) are
// injected by nmbrsTools.js so there is no import cycle.
//
// SOAP: every method, parameter name, casing and order below comes from the v3
// WSDLs (api.nmbrs.nl/soap/v3/<Service>.asmx?WSDL). The casing differs per
// method (CompanyID vs CompanyId) and the envelope must follow the WSDL's order.
// REST: `rest` names the per-company list under /api/companies/{id}/employees/
// (nmbrsRest.mts cites the operation page of each). REST answers histories:
// lease cars come without a year/period filter there.
//
// PRIVACY: these tools return salary, contract and personal data. Rows are
// never logged (only the tool name and the company id). The personal-info bulk
// call passes through an ALLOW-LIST of fields: BSN, home address and private
// contact details never reach the model.

const { PAGING_PROPS, parsePaging, shapePage } = require('./nmbrsPaging');
const { restPersonalInfoRow } = require('./nmbrsRest.mts');

const COMPANY_PROP = { type: 'string', description: 'Company ID from nmbrs_list_companies.' };
const YEAR_PROP = { type: 'integer', description: 'Calendar year, e.g. 2026.' };
const PERIOD_PROP = { type: 'integer', description: 'Period/month, 1-13.' };

/**
 * @param {string} name
 * @param {string} description
 * @param {Record<string, unknown>} extra
 * @param {string[]} required
 */
function bulkTool(name, description, extra, required) {
    return {
        type: 'function',
        function: {
            name,
            description: `${description} Read-only. Paged: the result has total, hasMore and nextOffset. Payroll data is sensitive — only retrieve what was asked.`,
            parameters: { type: 'object', properties: { companyId: COMPANY_PROP, ...extra, ...PAGING_PROPS }, required: ['companyId', ...required] },
        },
    };
}

const WAGE_KINDS = ['fixed', 'variable', 'all'];
const NMBRS_BULK_TOOLS = [
    bulkTool('nmbrs_list_company_wage_components', 'List wage components for all employees of a company in one year and period (REST only). Each row has a kind: fixed or variable.', {
        year: YEAR_PROP, period: PERIOD_PROP,
        kind: { type: 'string', enum: WAGE_KINDS, description: 'Which components to return. Defaults to all.' },
    }, ['year', 'period']),
    bulkTool('nmbrs_list_company_employments', 'List the employment periods of every employee of a NMBRS company, including the first start date (InitialStartDate), for anniversaries.', {}, []),
    bulkTool('nmbrs_list_company_lease_cars', 'List the lease cars of every employee of a NMBRS company in a given year and period, for term checks (over the REST API the whole lease-car history is returned).', { year: YEAR_PROP, period: PERIOD_PROP }, ['year', 'period']),
    bulkTool('nmbrs_list_company_svw_settings', 'List the social-insurance settings (SVW) of every employee of a NMBRS company: collective agreement (CAO), influence on the obliged insurance, sector, risk group.', {}, []),
    bulkTool('nmbrs_list_company_runs', 'List the payroll runs of a NMBRS company in a given year, to choose a run.', { year: YEAR_PROP }, ['year']),
    bulkTool('nmbrs_list_company_personal_info', 'List personal information of all employees of a NMBRS company. REST gives employeeId and info history. Read contracts and salaries separately via the company tools. SOAP includes their basics. BSN, address and private contact details are left out.', {}, []),
    bulkTool('nmbrs_list_company_contracts', 'List the contract history of every employee of a NMBRS company in one call (instead of one call per employee).', {}, []),
    bulkTool('nmbrs_list_company_salaries', 'List the salary history (up to the current period) of every employee of a NMBRS company in one call (instead of one call per employee).', {}, []),
];

// Fields of PersonalInfoContractSalaryAddress that may reach the model.
const PERSONAL_INFO_FIELDS = [
    'EmployeeID', 'EmployeeNumber', 'FirstName', 'Prefix', 'LastName', 'Birthday', 'Gender',
    'ContractStartDate', 'ContractEndDate', 'SalaryType', 'SalaryValue', 'HourlyWage', 'ContractHours',
    'EmployeeType', 'CompanyId',
];

/**
 * @param {unknown} row
 * @param {string[]} allowed
 */
function pickFields(row, allowed) {
    if (!row || typeof row !== 'object') return {};
    const source = /** @type {Record<string, unknown>} */ (row);
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const key of allowed) if (key in source) out[key] = source[key];
    return out;
}

// Fields of one employee (nmbrs_get_employee) that may reach the model: identity,
// name and work contact. Not the BSN, identification documents, nationality,
// place of birth, partner, marital status, private contact details or emergency
// contacts. Matched case-insensitively at any depth, because the REST answer
// nests and camel-cases what SOAP's PersonalInfo returns flat.
const EMPLOYEE_FIELDS = [
    'Id', 'EmployeeId', 'EmployeeNumber', 'Title', 'TitleAfter', 'FirstName', 'Initials', 'Prefix',
    'LastName', 'Nickname', 'Gender', 'Birthday', 'BirthDate', 'EmailWork', 'BusinessEmail',
    'TelephoneWork', 'TelephoneMobileWork', 'BusinessPhone', 'BusinessMobilePhone',
];

/**
 * Collect the allowed fields of a possibly nested record into one flat object;
 * everything else, at every depth, is left behind.
 * @param {unknown} row
 * @param {string[]} allowed
 */
function pickFieldsDeep(row, allowed) {
    const wanted = new Map(allowed.map((k) => [k.toLowerCase(), k]));
    /** @type {Record<string, unknown>} */
    const out = {};
    /** @param {unknown} node @param {number} depth */
    const walk = (node, depth) => {
        if (!node || typeof node !== 'object' || Array.isArray(node) || depth > 4) return;
        for (const [key, value] of Object.entries(node)) {
            const name = wanted.get(key.toLowerCase());
            if (name && !(name in out) && (value === null || typeof value !== 'object')) out[name] = value;
            else if (value && typeof value === 'object') walk(value, depth + 1);
        }
    };
    walk(row, 0);
    return out;
}

// name -> SOAP call. `params` lists the envelope parameters IN WSDL ORDER:
// [soapName, argName].
// `rest`: the per-company list over REST ('runs' is the run list of the company).
/**
 * @typedef {import('./nmbrsRest.mts').CompanyEmployeeList} CompanyEmployeeList
 * @typedef {{ rest: CompanyEmployeeList | 'runs' | 'wages', scope: string, params: string[][],
 *   service?: string, method?: string, fields?: string[], restProject?: (row: unknown) => unknown }} BulkSpec
 * @type {Record<string, BulkSpec>}
 */
const BULK_SPECS = {
    nmbrs_list_company_wage_components: { rest: 'wages', scope: 'wage components', params: [] },
    nmbrs_list_company_employments: { service: 'EmployeeService', method: 'Employment_GetAll_AllEmployeesByCompany', params: [['CompanyID', 'companyId']], scope: 'employments', rest: 'employments' },
    nmbrs_list_company_lease_cars: { service: 'EmployeeService', method: 'LeaseCar_GetAll_EmployeesByCompany', params: [['CompanyId', 'companyId'], ['Period', 'period'], ['Year', 'year']], scope: 'lease cars', rest: 'leasecars' },
    nmbrs_list_company_svw_settings: { service: 'EmployeeService', method: 'SVW_GetAll_AllEmployeesByCompany', params: [['CompanyID', 'companyId']], scope: 'SVW settings', rest: 'svwsettings' },
    nmbrs_list_company_runs: { service: 'CompanyService', method: 'Run_GetList', params: [['CompanyId', 'companyId'], ['Year', 'year']], scope: 'runs', rest: 'runs' },
    nmbrs_list_company_personal_info: { service: 'EmployeeService', method: 'PersonalInfoContractSalaryAddress_GetAll_AllEmployeesByCompany', params: [['CompanyID', 'companyId']], scope: 'employees', fields: PERSONAL_INFO_FIELDS, rest: 'personalinfo', restProject: restPersonalInfoRow },
    nmbrs_list_company_contracts: { service: 'EmployeeService', method: 'Contract_GetAll_AllEmployeesByCompany', params: [['CompanyID', 'companyId']], scope: 'employee contract lists', rest: 'contracts' },
    // WSDL documentation: "Get all salary, until current period."
    nmbrs_list_company_salaries: { service: 'EmployeeService', method: 'Salary_GetAll_AllEmployeesByCompany', params: [['CompanyID', 'companyId']], scope: 'employee salary lists', rest: 'salaries' },
};

/**
 * The REST rows of a bulk tool, through the allow-list where the tool has one.
 * @param {BulkSpec} spec @param {string} companyId @param {Record<string, unknown>} values
 * @param {Parameters<typeof executeBulkTool>[3]} deps
 */
async function fetchRestRows(spec, companyId, values, deps) {
    if (!deps.restRows || !deps.restRuns) throw new Error('NMBRS REST is not available.');
    if (spec.rest === 'wages') {
        return wageComponentRows(deps.restRows, companyId, { year: values.year, period: values.period }, values.kind);
    }
    const rows = spec.rest === 'runs'
        ? await deps.restRuns(companyId, /** @type {number} */ (values.year))
        : await deps.restRows(spec.rest, companyId, {});
    return spec.restProject ? rows.map(spec.restProject) : rows;
}

/**
 * REST returns a history per employee. An optional employeeId narrows the same
 * two reads for the existing single-employee tool.
 * @param {(list: CompanyEmployeeList, companyId: string, filter: Record<string, unknown>) => Promise<unknown[]>} read
 * @param {string} companyId @param {Record<string, unknown>} filter @param {unknown} kind
 */
async function wageComponentRows(read, companyId, filter, kind) {
    const rows = [];
    const lists = /** @type {const} */ ([['fixed', 'fixedWageComponents'], ['variable', 'variablewagecomponents']]);
    for (const [type, list] of lists) {
        if (kind !== 'all' && kind !== type) continue;
        const batch = await read(list, companyId, filter);
        for (const row of batch) rows.push({ .../** @type {Record<string, unknown>} */ (row), kind: type });
    }
    return rows;
}

/**
 * @param {string} toolName
 * @returns {boolean}
 */
function isBulkTool(toolName) {
    return Object.prototype.hasOwnProperty.call(BULK_SPECS, toolName);
}

/**
 * @param {string} toolName
 * @param {Record<string, any>} args
 * @param {{ mode: string }} creds
 * @param {{ soapRequest: (creds: any, service: string, method: string, params: Record<string, unknown>) => Promise<unknown>, coerceArray: (node: unknown) => any[], validId: (v: unknown) => boolean, parseYear: (v: unknown) => number | null, parsePeriod: (v: unknown) => number | null | 'invalid', log: { info: (m: string) => void }, cachedRows?: import('./nmbrsPageCacheBinding').CachedRows, restRows?: (list: CompanyEmployeeList, companyId: string, filter: Record<string, unknown>) => Promise<unknown[]>, restRuns?: (companyId: string, year: number) => Promise<unknown[]> }} deps
 */
async function executeBulkTool(toolName, args, creds, deps) {
    const spec = BULK_SPECS[toolName];
    const companyId = String(args.companyId || '').trim();
    if (!deps.validId(companyId)) return { error: 'Invalid companyId. Use an ID from nmbrs_list_companies.' };
    const values = bulkFilters(spec, args, deps, creds.mode);
    if ('error' in values) return values;
    const paging = parsePaging(args);
    if ('error' in paging) return { error: paging.error };
    deps.log.info(`[NMBRS] ${toolName} for company ${companyId} (offset ${paging.offset})`);
    const fetchRows = creds.mode === 'rest' ? () => fetchRestRows(spec, companyId, values, deps) : async () => {
        /** @type {Record<string, unknown>} */
        const params = { companyId, ...values };
        if (!spec.service || !spec.method) throw new Error('This NMBRS tool requires REST.');
        const soapParams = Object.fromEntries(spec.params.map(([key, arg]) => [key, params[arg]]));
        const fetched = deps.coerceArray(await deps.soapRequest(creds, spec.service, spec.method, soapParams));
        const { fields } = spec;
        return fields ? fetched.map(row => pickFields(row, fields)) : fetched;
    };
    // Cache the full, filtered list. The period and component kind are part of its identity.
    const rows = deps.cachedRows
        ? await deps.cachedRows({ tool: toolName, companyId, args: values, fetchRows, fresh: paging.offset === 0 })
        : await fetchRows();
    return shapePage(rows, paging, spec.scope);
}

/**
 * @param {BulkSpec} spec @param {Record<string, unknown>} args
 * @param {Parameters<typeof executeBulkTool>[3]} deps @param {string} mode
 * @returns {Record<string, unknown>}
 */
function bulkFilters(spec, args, deps, mode) {
    /** @type {Record<string, unknown>} */
    const values = {};
    const wages = spec.rest === 'wages';
    if (wages) {
        if (mode !== 'rest') return { error: 'Company wage components require a NMBRS REST connection.' };
        const kind = args.kind === undefined ? 'all' : args.kind;
        if (typeof kind !== 'string' || !WAGE_KINDS.includes(kind)) return { error: 'Invalid kind. Use fixed, variable or all.' };
        values.kind = kind;
    }
    if (wages || spec.params.some(p => p[1] === 'year')) {
        const year = deps.parseYear(args.year);
        if (!year) return { error: 'Invalid year. Provide a 4-digit calendar year, e.g. 2026.' };
        values.year = year;
    }
    if (wages || spec.params.some(p => p[1] === 'period')) {
        const period = deps.parsePeriod(args.period);
        if (!period || period === 'invalid') return { error: 'Invalid period. Use a number 1-13.' };
        values.period = period;
    }
    return values;
}

module.exports = { NMBRS_BULK_TOOLS, wageComponentRows, isBulkTool, executeBulkTool, pickFields, pickFieldsDeep, PERSONAL_INFO_FIELDS, EMPLOYEE_FIELDS };
