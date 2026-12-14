import { PEOPLE, PROJECTS, priorities } from './model.mts';
import { formula } from './actions.mts';
import { block, button, card, form, header, input, onlyPlanner, page } from './ui.mts';

const hidden = { ...onlyPlanner, showInNav: false, maxWidth: 'medium' };
const project = { tableId: PROJECTS, displayField: 'name', valueFrom: formula('screen.params.project') };
const decimal = { min: 0, step: 0.01 };
const review = "screen.params.review == 'yes'";
const proposed = (key: string) => formula(review + ' ? vars.proposal.' + key + ' : null');
const addJob = page({ id: 'addjob', name: 'Nieuwe werkbon', icon: 'Plus', description: 'Koppel een opdracht aan een project, medewerker en werkdag.' }, [
    header('addjob', 'Werkbon inplannen', 'Controleer de opdracht en kies de inzet.', [button('canceljob', 'Terug', 'jobs', 'ArrowLeft', false)]),
    block('proof', 'callout', {
        title: 'AI-concept · controleer de bron',
        text: 'Controleer alle velden voordat je de werkbon inplant.',
        tone: 'info',
    }, { visibleWhen: formula(review + ' && vars.proposal.evidence'),
        computed: { title: formula("'In de melding gevonden · “' + vars.proposal.evidence + '”'") } }),
    block('check', 'callout', { title: 'AI-concept · controleer de bron', tone: 'warning',
        text: 'Geen letterlijk fragment in de melding gevonden. Vergelijk het concept met de melding en eventuele bijlage voordat je inplant.',
    }, { visibleWhen: formula(review + ' && !vars.proposal.evidence') }),
    card('newjob', 'Opdracht', [form('job', 'addjob', 'Werkbon inplannen', [
        input('title', 'text', 'title', 'Werkzaamheden', { span: 12, valueFrom: proposed('title') }),
        input('projectid', 'relation', 'project', 'Project', project),
        input('priority', 'select', 'priority', 'Prioriteit', { options: priorities, defaultValue: 'Normaal', valueFrom: proposed('priority') }),
        input('person', 'relation', 'resource', 'Medewerker', { tableId: PEOPLE, displayField: 'name', valueFrom: formula('screen.params.person') }),
        input('when', 'date', 'planned', 'Werkdag', { defaultValue: 'today', valueFrom: formula('screen.params.date') }),
        input('start', 'text', 'start_time', 'Aanvang', { required: false, placeholder: '08:00' }),
        input('duration', 'number', 'duration', 'Geplande uren', { defaultValue: 1, step: 0.25, min: 0.25, max: 24 }),
        input('descr', 'textarea', 'description', 'Toelichting', { span: 12, required: false, rows: 4, dictation: true, valueFrom: proposed('description') }),
    ])]),
], hidden);

const addProject = page({ id: 'addproject', name: 'Nieuw project', icon: 'Plus', description: 'Start een nieuw project.' }, [
    header('addpr', 'Nieuw project', 'Na het aanmaken kun je werkbonnen en calculatieregels toevoegen.', [button('cancelpr', 'Terug', 'projects', 'ArrowLeft', false)]),
    card('prcard', 'Projectgegevens', [form('project', 'addproject', 'Project aanmaken', [
        input('prname', 'text', 'name', 'Projectnaam'),
        input('client', 'text', 'client', 'Opdrachtgever'),
        input('place', 'text', 'city', 'Plaats', { required: false }),
        input('phase', 'text', 'phase', 'Fase', { defaultValue: 'Voorbereiding' }),
        input('deadline', 'date', 'deadline', 'Oplevering', { required: false }),
        input('budget', 'number', 'budget', 'Budget in euro', { ...decimal, required: false }),
    ])]),
], hidden);

const addLine = page({ id: 'addcost', name: 'Nieuwe regel', icon: 'Plus', description: 'Voeg arbeid en materiaal toe aan de calculatie.' }, [
    header('addcost', 'Calculatieregel', 'Vul de prijs en uren per stuk in.', [button('cancell', 'Terug', 'costs', 'ArrowLeft', false)]),
    card('costcard', 'Regelgegevens', [form('cost', 'addcost', 'Regel toevoegen', [
        input('lproj', 'relation', 'project', 'Project', project),
        input('lcat', 'text', 'category', 'Onderdeel'),
        input('ltitle', 'text', 'title', 'Omschrijving', { span: 12 }),
        input('lqty', 'number', 'quantity', 'Aantal', { ...decimal, min: 0.01, defaultValue: 1 }),
        input('lunit', 'text', 'unit', 'Eenheid', { defaultValue: 'st' }),
        input('lcost', 'number', 'price', 'Stukprijs in euro', decimal),
        input('lhour', 'number', 'time_per_unit', 'Uren per stuk', { ...decimal, defaultValue: 0 }),
        input('lrate', 'number', 'hourly_rate', 'Uurtarief in euro', { ...decimal, defaultValue: 0 }),
    ])]),
], hidden);

const intake = page({ id: 'intake', name: 'AI-intake', icon: 'Sparkles', description: 'Maak een controleerbaar voorstel uit een melding of document.' }, [
    header('assist', 'Van melding naar werkbon', 'AI stelt werkzaamheden en prioriteit voor. Je controleert het voorstel en kiest zelf het project en de medewerker.'),
    card('intake', 'Melding', [form('intake', 'intake', 'Concept maken met AI', [
        input('message', 'textarea', 'message', 'Melding of toelichting', { span: 12, rows: 6, dictation: true, placeholder: 'Plak de aanvraag of beschrijf het werk.' }),
        input('document', 'file', 'document', 'Bijlage (optioneel)', { span: 12, required: false, multiple: false, accept: '.pdf,.jpg,.jpeg,.png' }),
        block('hint', 'text', { muted: true, text: 'De ingevoerde melding en bijlage gaan naar het AI-model van je organisatie. Je maakt pas een werkbon aan als je het concept inplant.' }),
    ])]),
], hidden);

export const forms = [addJob, addProject, addLine, intake];
