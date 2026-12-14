/** Shared work is separate from cost lines and from each person's own notes. */
export const PROJECTS = 'tbl_pdprojects';
export const PEOPLE = 'tbl_pdpeople';
export const TASKS = 'tbl_pdtasks';
export const LINES = 'tbl_pdlines';
export const NOTES = 'tbl_pdnotes';
export const PLANNERS = ['planner'];

export const roles = [
    { key: 'planner', label: 'Planner' },
    { key: 'team', label: 'Uitvoering' },
];
const full = { read: 'all', create: true, update: 'all', delete: 'all' };
const view = { read: 'all', create: false, update: 'none', delete: 'none' };
const personal = { read: 'own', create: true, update: 'own', delete: 'own' };
const access = (team = view) => ({ default: 'role', roles: { planner: full, team } });
const managerEdit = { access: { write: PLANNERS } };

function field(id: string, key: string, name: string, type = 'text', options = {}) {
    return { id: 'fld_pd' + id, key, name, type, ...options };
}
function number(id: string, key: string, name: string, max: number, min = 0) {
    return field(id, key, name, 'number', { required: true, validation: { min, max } });
}
function link(id: string, key: string, name: string, table: string) {
    const relation = { table, displayField: 'name', onDelete: 'restrict' };
    return field(id, key, name, 'relation', { required: true, relation, ...managerEdit });
}
function lookup(id: string, key: string, name: string, relation: string) {
    return field(id, key, name, 'lookup', { lookup: { relation, field: 'name' } });
}
export const options = (values: string[]) => values.map(value => ({ value, label: value }));
export const priorities = options(['Normaal', 'Hoog', 'Spoed']);
export const states = options(['Gepland', 'Bezig', 'Gereed']);
export const open = { field: 'status', op: 'neq', value: 'Gereed' };
const required = { required: true };
const select = { ...required, validation: { enforceOptions: true } };

const projects = {
    id: PROJECTS, key: 'projects', name: 'Projecten', icon: 'Folders', access: access(),
    fields: [
        field('pname', 'name', 'Project', 'text', required),
        field('pclient', 'client', 'Opdrachtgever', 'text', required),
        field('pcity', 'city', 'Plaats'),
        field('pdate', 'deadline', 'Oplevering', 'date'),
        field('pstate', 'phase', 'Fase'),
        field('pbudget', 'budget', 'Budget', 'number', { validation: { min: 0 }, access: { read: PLANNERS, write: PLANNERS } }),
        field('pcount', 'remaining', 'Open werk', 'rollup', { rollup: { table: TASKS, relation: 'project', fn: 'count', filter: [open] } }),
    ],
    indexes: [{ fields: ['name'] }],
};

const people = {
    id: PEOPLE, key: 'resources', name: 'Medewerkers', icon: 'Users', access: access(),
    fields: [
        field('rname', 'name', 'Naam', 'text', required),
        field('rteam', 'discipline', 'Vakgebied'),
        number('rcap', 'capacity', 'Uren per werkdag', 24),
    ],
};

const tasks = {
    id: TASKS, key: 'tasks', name: 'Werkbonnen', icon: 'ClipboardList',
    access: access({ ...view, update: 'all' }),
    fields: [
        field('tref', 'ref', 'Bonnummer', 'autonumber', { unique: true }),
        field('ttitle', 'title', 'Werkzaamheden', 'text', { ...required, ...managerEdit, validation: { maxLength: 140 } }),
        link('tpr', 'project', 'Project', PROJECTS),
        lookup('tpname', 'project_name', 'Projectnaam', 'project'),
        link('tuser', 'resource', 'Medewerker', PEOPLE),
        lookup('tuname', 'assignee', 'Ingepland bij', 'resource'),
        field('tdate', 'planned', 'Werkdag', 'date', { ...required, ...managerEdit }),
        field('tstart', 'start_time', 'Aanvang', 'text', managerEdit),
        { ...number('ttime', 'duration', 'Geplande uren', 24, 0.01), ...managerEdit },
        field('tstatus', 'status', 'Status', 'select', { ...select, options: states }),
        field('tpri', 'priority', 'Prioriteit', 'select', { ...select, ...managerEdit, options: priorities }),
        field('tdetail', 'description', 'Opdracht', 'text', { ...managerEdit, validation: { maxLength: 4000 } }),
        field('ttone', 'tone', 'Kleur', 'text', managerEdit),
    ],
    indexes: [{ fields: ['resource', 'planned'] }, { fields: ['project'] }],
};

const lines = {
    id: LINES, key: 'costs', name: 'Calculatieregels', icon: 'Calculator',
    access: access({ ...view, read: 'none' }),
    fields: [
        link('lpr', 'project', 'Project', PROJECTS),
        lookup('lpname', 'project_name', 'Projectnaam', 'project'),
        field('ltitle', 'title', 'Omschrijving', 'text', required),
        field('lgroup', 'category', 'Onderdeel', 'text', required),
        field('lunit', 'unit', 'Eenheid'),
        number('lqty', 'quantity', 'Aantal', 1000000, 0.000001),
        number('lcost', 'price', 'Stukprijs', 10000000),
        number('lhours', 'time_per_unit', 'Uren per stuk', 10000),
        number('lrate', 'hourly_rate', 'Uurtarief', 100000),
    ],
    indexes: [{ fields: ['project'] }],
};

const notes = {
    id: NOTES, key: 'notes', name: 'Persoonlijke notities', icon: 'NotebookPen',
    access: { default: 'role', roles: { team: personal, planner: personal } },
    fields: [
        field('ntext', 'body', 'Notitie', 'text', { ...required, validation: { maxLength: 4000 } }),
        field('ndate', 'day', 'Datum', 'date', required),
    ],
};

export const dataModel = {
    modelVersion: 1, tables: [projects, people, tasks, lines, notes],
    roles, roleMapping: { default: 'team', byGroup: {} },
};
