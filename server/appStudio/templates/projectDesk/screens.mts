import { PROJECTS, PEOPLE, TASKS, LINES, NOTES, open, states } from './model.mts';
import { formula } from './actions.mts';
import { block, button, card, field, form, from, grid, header, input, onlyPlanner, page, selected } from './ui.mts';

const costProps = { unitCostKey: 'price', hoursPerUnitKey: 'time_per_unit', hourlyRateKey: 'hourly_rate', pagination: 'loadMore' };
const work = (id: string, filter: object[], initialFilter = 'open') => block(id, 'work_queue', {
    source: from(TASKS, 'planned', filter), titleKey: 'title', detailKey: 'project_name', dueKey: 'planned',
    initialFilter, doneValue: 'Gereed', actionLabel: 'Afronden', pagination: 'loadMore',
}, { onRowClick: 'act_pdwork', onChange: 'act_pddone' });

function stat(id: string, icon: string, label: string, filter: object[], hours = false) {
    const operation = hours ? { fn: 'sum', field: 'duration' } : { fn: 'count' };
    const value = { kind: 'aggregate', tableId: TASKS, filter, aggregates: [{ ...operation, as: 'n' }], pick: { row: 'first', column: 'n' } };
    return block(id, 'stat', { icon, label, value, look: 'tile' }, { style: { span: 3, spanMd: 6, spanSm: 6 }, onClick: 'act_pdjobs' });
}

const home = page({ id: 'home', name: 'Overzicht', icon: 'House', description: 'Bekijk open werk en planning voor je team.' }, [
    header('home', 'Dagstart', 'Open een werkbon voor de opdracht of rond hem direct af.'),
    stat('open', 'ClipboardList', 'Open werkbonnen', [open]),
    stat('now', 'CalendarDays', 'Vandaag gepland', [open, { field: 'planned', op: 'eq', value: formula('today') }]),
    stat('prio', 'CircleAlert', 'Spoed', [open, { field: 'priority', op: 'eq', value: 'Spoed' }]),
    stat('hours', 'Clock', 'Resterende uren', [open], true),
    work('daily', []),
]);

const jobs = page({ id: 'jobs', name: 'Werkbonnen', icon: 'ClipboardList', description: 'Doorzoek alle opdrachten en wijzig de status.' }, [
    header('jobs', 'Werkbonnen', 'Klik op de omschrijving om de opdracht en de planning te bekijken.'),
    work('alljobs', [], 'all'),
]);

const workSource = { kind: 'record', tableId: TASKS, filter: [selected('id', 'jobId')] };
const job = page({ id: 'work', name: 'Werkbon', icon: 'FileText', description: 'Lees de opdracht en werk de voortgang bij.' }, [
    header('work', 'Werkbon', 'Opdracht en uitvoering', [button('backjob', 'Werkbonnen', 'jobs', 'ArrowLeft', false)], formula('vars.jobTitle')),
    card('jobcard', 'Opdracht', [
        block('details', 'record_detail', {
            source: workSource, columns: 2, fields: [
                field('ref', 'Bonnummer', 'number'), field('project_name', 'Project'), field('description', 'Uit te voeren werk'),
                field('assignee', 'Medewerker'), field('planned', 'Werkdag', 'date'), field('start_time', 'Aanvang'),
                field('duration', 'Geplande uren', 'number'), field('priority', 'Prioriteit', 'badge'),
            ],
        }),
    ], 8),
    card('jobstate', 'Voortgang', [
        form('status', 'status', 'Status opslaan', [
            input('setstate', 'select', 'status', 'Status', { span: 12, options: states, valueFrom: { ...workSource, path: 'status' } }),
        ], { resetKey: 'vars.jobId' }),
    ], 4),
], { showInNav: false, maxWidth: 'wide' });

const projects = page({ id: 'projects', name: 'Projecten', icon: 'Folders', description: 'Zoek een project en open de bijbehorende werkbonnen.' }, [
    header('projs', 'Projecten', 'Selecteer een project om de werkzaamheden te bekijken.', [button('newpr', 'Nieuw project', 'newproject')]),
    grid('projgrid', from(PROJECTS, 'name'), [
        field('name', 'Project'), field('client', 'Opdrachtgever'), field('city', 'Plaats'), field('phase', 'Fase', 'badge'),
        field('deadline', 'Oplevering', 'date'), field('remaining', 'Open werk', 'number'),
    ], { onRowClick: 'act_pdproject' }),
]);

const projectFilter = [selected('project', 'projectId')];
const project = page({ id: 'project', name: 'Project', icon: 'FolderOpen', description: 'Bekijk projectgegevens, werkbonnen en calculatie.' }, [
    header('project', 'Project', 'Projectdossier', [button('backpr', 'Projecten', 'projects', 'ArrowLeft', false)], formula('vars.projectName')),
    block('tabs', 'tabs', {}, { children: [
        block('overview', 'tab', { label: 'Overzicht', icon: 'FileText' }, { children: [
            block('project', 'record_detail', {
                source: { kind: 'record', tableId: PROJECTS, filter: [selected('id', 'projectId')] },
                fields: [field('client', 'Opdrachtgever'), field('phase', 'Fase', 'badge'), field('city', 'Plaats'),
                    field('deadline', 'Oplevering', 'date'), field('remaining', 'Open werk', 'number')], columns: 2,
            }),
        ] }),
        block('tabjobs', 'tab', { label: 'Werkbonnen', icon: 'ClipboardList' }, { children: [
            button('forjob', 'Werkbon toevoegen', 'projectjob'), work('prwork', projectFilter, 'all'),
        ] }),
        block('tabcost', 'tab', { label: 'Calculatie', icon: 'Calculator' }, { ...onlyPlanner, children: [
            button('forline', 'Regel toevoegen', 'prcost'),
            block('prsheet', 'estimate_sheet', { ...costProps, groupKey: 'category', source: from(LINES, 'category', projectFilter) }, { onChange: 'act_pdupdate' }),
        ] }),
    ] }),
], { showInNav: false });

const plan = page({ id: 'plan', name: 'Planning', icon: 'CalendarRange', description: 'Verdeel werkzaamheden per medewerker en dag.' }, [
    header('plan', 'Capaciteitsplanning', 'Sleep werk naar een andere plek of gebruik de verplaatsknop. Met het plusje plan je nieuw werk in.'),
    block('schedule', 'resource_planner', {
        source: from(TASKS, 'planned'), resources: from(PEOPLE, 'name'), pagination: 'loadMore',
        resourceIdKey: 'resource', dateKey: 'planned', hoursKey: 'duration', startKey: 'start_time', detailKey: 'project_name',
        subtitleKey: 'discipline', capacityKey: 'capacity',
    }, { onClick: 'act_pdslot', onCardMove: 'act_pdmove', onRowClick: 'act_pdwork' }),
], onlyPlanner);

const costs = page({ id: 'costs', name: 'Calculatie', icon: 'Calculator', description: 'Bereken materiaalkosten en arbeidskosten per project.' }, [
    header('costs', 'Calculatie', 'Bedragen exclusief btw. Open een groep of bewerk een regel om de kosten opnieuw te berekenen.',
        [button('newline', 'Regel toevoegen', 'newcost')]),
    block('sheet', 'estimate_sheet', {
        ...costProps, groupKey: 'project_name', subgroupKey: 'category', source: from(LINES, 'category'),
    }, { onChange: 'act_pdupdate' }),
], onlyPlanner);

const people = page({ id: 'people', name: 'Team', icon: 'Users', description: 'Beheer medewerkers en dagelijkse capaciteit.' }, [
    header('people', 'Team', 'De planning gebruikt de capaciteit per werkdag.'),
    grid('teamgrid', from(PEOPLE, 'name'), [
        field('name', 'Naam'), field('discipline', 'Vakgebied'), field('capacity', 'Uren per werkdag', 'number'),
    ].map(column => ({ ...column, editable: true })), { style: { span: 8, spanMd: 12, spanSm: 12 } }),
    card('teamcard', 'Medewerker toevoegen', [form('person', 'adduser', 'Toevoegen', [
        input('pname', 'text', 'name', 'Naam', { span: 12 }),
        input('pskill', 'text', 'discipline', 'Vakgebied', { span: 12, required: false }),
        input('pcap', 'number', 'capacity', 'Uren per werkdag', { span: 12, defaultValue: 8, step: 0.25, min: 0, max: 24 }),
    ])], 4),
], onlyPlanner);

function workload(id: string, title: string, dimension: string, metric: object, label: string) {
    const source = {
        kind: 'aggregate', tableId: TASKS, groupBy: [{ field: dimension }], aggregates: [{ ...metric, as: 'result' }], limit: 200,
    };
    return block(id, 'chart', { framed: true, chartType: 'bar', title, source, xKey: dimension, series: [{ key: 'result', label }] },
        { style: { span: 6, spanSm: 12 } });
}
const report = page({ id: 'report', name: 'Rapportage', icon: 'ChartColumn', description: 'Vergelijk geplande uren en de voortgang van het werk.' }, [
    header('report', 'Werkverdeling', 'Uren per werkdag en het aantal werkbonnen per status.'),
    workload('days', 'Geplande uren per dag', 'planned', { fn: 'sum', field: 'duration' }, 'Uren'),
    workload('state', 'Werkbonnen per status', 'status', { fn: 'count' }, 'Werkbonnen'),
    grid('detail', from(TASKS, 'planned'), [
        field('planned', 'Werkdag', 'date'), field('project_name', 'Project'), field('title', 'Werkbon'),
        field('assignee', 'Medewerker'), field('duration', 'Uren', 'number'), field('status', 'Status', 'badge'),
    ], { onRowClick: 'act_pdwork' }),
]);

const notes = page({ id: 'notes', name: 'Notities', icon: 'NotebookPen', description: 'Leg je eigen aandachtspunten vast.' }, [
    header('notes', 'Notities', 'Teamleden zien hier alleen hun eigen notities. De app-eigenaar heeft toegang tot alle rijen.'),
    card('notesfrm', 'Nieuwe notitie', [form('note', 'note', 'Notitie toevoegen', [
        input('nbody', 'textarea', 'body', 'Aandachtspunt', { span: 12, rows: 4 }),
        input('ndate', 'date', 'day', 'Datum', { span: 12, defaultValue: 'today' }),
    ])], 4),
    grid('notelist', { ...from(NOTES, 'day'), sort: [{ field: 'day', dir: 'desc' }] }, [
        field('day', 'Datum', 'date'), field('body', 'Notitie'),
    ], { style: { span: 8, spanMd: 12, spanSm: 12 } }),
]);

export const screens = [home, jobs, projects, plan, costs, people, report, notes, job, project];
