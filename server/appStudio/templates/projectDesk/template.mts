import { dataModel, roles } from './model.mts';
import { seedWeek, seed } from './example.mts';
import { actions, variables } from './actions.mts';
import { screens } from './screens.mts';
import { forms } from './forms.mts';

const nav = {
    style: 'workspace',
    groups: [
        { id: 'nvg_pdwork', label: 'Uitvoering', screens: ['scr_pdjobs', 'scr_pdprojects', 'scr_pdplan'] },
        { id: 'nvg_pdcost', label: 'Bedrijfsvoering', screens: ['scr_pdcosts', 'scr_pdpeople', 'scr_pdreport'] },
        { id: 'nvg_pdself', label: 'Mijn werk', screens: ['scr_pdnotes'] },
    ],
    items: [
        { id: 'nvi_pdnew', label: 'Nieuwe werkbon', icon: 'Plus', screenId: 'scr_pdaddjob' },
        { id: 'nvi_pdai', label: 'AI-intake', icon: 'Sparkles', screenId: 'scr_pdintake' },
    ],
};

export const template = {
    id: 'app-project-desk', version: 1, title: 'Project desk', icon: 'PanelsTopLeft', category: 'Data',
    description: 'Plan jobs, manage capacity and estimate materials and labour. Includes a Dutch team workspace, example projects and an optional AI intake with human review.',
    tags: ['projects', 'planning', 'estimates', 'tasks', 'AI', 'calculatie', 'werkbonnen', 'projecten'],
    dataModel, seed, seedWeek,
    definition: {
        schemaVersion: 5, homeScreenId: 'scr_pdhome',
        meta: { name: 'Projectdesk', description: 'Werkbonnen, teamplanning en calculatie', icon: 'PanelsTopLeft' },
        theme: { primary: '#1E5CD7', radius: 'md', density: 'comfortable', fontScale: 'md', appearance: 'auto' },
        design: { preset: 'cloud', font: 'inter', surface: 'soft', motion: 'subtle', chartPalette: 'brand', accentEdge: 'none', logoUrl: null },
        format: { language: 'nl-NL', timeZone: 'Europe/Amsterdam', currency: 'EUR', currencyDecimals: 2, dateFormat: 'd MMM yyyy' },
        roles: roles.map(({ key, label }) => ({ id: key, name: label })),
        nav, actions, variables, screens: [...screens, ...forms],
    },
};
