/** The page envelope is stable across transports. History rows inside it are provider specific. */
type Row = Record<string, unknown>;
type Schema = { shape: Record<string, string>; sample: Row };

function list(description: string, example: Row): Schema {
    return {
        shape: {
            items: 'array of ' + description, count: 'integer',
            truncated: 'boolean (optional)', message: 'string (optional)',
        },
        sample: { items: [example], count: 1 },
    };
}

function page(description: string, example: Row): Schema {
    const base = list(description, example);
    return {
        shape: {
            ...base.shape, total: 'integer', offset: 'integer',
            hasMore: 'boolean', nextOffset: 'integer or null',
        },
        sample: { ...base.sample, total: 1, offset: 0, hasMore: false, nextOffset: null },
    };
}

const employee = { employeeId: 'sample-employee' };
const wages = { ...employee, kind: 'fixed' };
const slips = page('{ employeeId, footer: { [key]: string } }', { ...employee, footer: {} });

const declarations: Record<string, Schema> = {
    nmbrs_list_debtors: list('debtor records (REST debtorId, SOAP Id)', { debtorId: 'sample-debtor' }),
    nmbrs_list_companies: list('company records (REST companyId, SOAP Id)', { companyId: 'sample-company' }),
    nmbrs_list_employees: page('employee records (REST employeeId, SOAP Id)', employee),
    nmbrs_get_employee: {
        shape: { employee: 'object with available identity and work fields (EmployeeId, FirstName, LastName, …) or null' },
        sample: { employee: { EmployeeId: employee.employeeId, FirstName: 'Sample' } },
    },
    nmbrs_list_employee_contracts: list('contract history records', employee),
    nmbrs_list_employee_salaries: list('salary history records', employee),
    nmbrs_list_employee_wage_components: list('{ kind: fixed or variable, …component fields }', wages),
    nmbrs_list_payslips: {
        shape: { error: 'string (use nmbrs_get_company_run_payslips with employeeId)' },
        sample: { error: 'Use nmbrs_get_company_run_payslips.' },
    },
    nmbrs_list_company_employments: page('employment histories per employee', employee),
    nmbrs_list_company_lease_cars: page('lease car histories per employee', employee),
    nmbrs_list_company_svw_settings: page('social insurance settings per employee', employee),
    nmbrs_list_company_runs: page('runs (REST payrollRunId, periodStart, periodEnd; SOAP ID, PeriodStart, PeriodEnd)',
        { payrollRunId: 'sample-run', periodStart: 1, periodEnd: 1 }),
    nmbrs_list_company_personal_info: page('REST { employeeId, info: [{ employeeNumber, firstName, lastName, birthDate, period, … }] } or SOAP { EmployeeID, FirstName, LastName, Birthday, … }',
        { ...employee, info: [{ firstName: 'Sample', employeeNumber: 'sample-number' }] }),
    nmbrs_list_company_contracts: page('contract histories per employee', employee),
    nmbrs_list_company_salaries: page('salary histories per employee', employee),
    nmbrs_list_company_wage_components: page('{ employeeId, kind: fixed or variable, …component fields }', wages),
    nmbrs_get_company_run_payslips: {
        shape: { runId: 'string', ...slips.shape },
        sample: { runId: 'sample-run', ...slips.sample },
    },
};

// Publish the same fields over MCP. Each envelope has a known type. Raw history
// records stay open because the two transports use different field names.
const fieldTypes: Record<string, string | string[]> = {
    items: 'array', count: 'integer', total: 'integer', offset: 'integer', hasMore: 'boolean',
    nextOffset: ['integer', 'null'], truncated: 'boolean', message: 'string',
    employee: ['object', 'null'], runId: 'string', error: 'string',
};

function withOutputSchema(declaration: Schema) {
    const properties = Object.fromEntries(Object.entries(declaration.shape).map(([field, description]) =>
        [field, { type: fieldTypes[field], description }]));
    const outputSchema = { type: 'object', properties, required: Object.keys(declaration.sample) };
    return { ...declaration, outputSchema };
}

export const OUTPUT_SCHEMAS_NMBRS = Object.fromEntries(
    Object.entries(declarations).map(([name, schema]) => [name, withOutputSchema(schema)]),
);
