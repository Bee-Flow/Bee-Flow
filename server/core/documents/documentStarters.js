// @typecheck
'use strict';

const TYPES = [
    ['security', 'Security statement', 'security', 'Describe the customer environment, applicable controls, responsibilities and open actions. Never claim certification or implemented controls without supplied evidence.'],
    ['proposal', 'Quote', 'quote', 'Describe the customer need, proposed scope, deliverables, exclusions, price and next steps.'],
    ['invoice', 'Invoice', 'invoice', 'Use supplied invoice identifiers, dates, line items, tax and totals. Never invent banking or tax details.'],
    ['letter', 'Letter', 'letter', 'Use a clear salutation, concise purpose, body and closing.'],
    ['report', 'General report', 'report', 'Start with an executive summary, then findings, evidence and recommendations.'],
];
/** @type {Record<string, string>} */
const DUTCH = {
    'Security statement':'Beveiligingsverklaring', Quote:'Offerte', Invoice:'Factuur', Letter:'Brief', 'General report':'Algemeen rapport',
    'Customer name':'Klantnaam', 'Document date':'Documentdatum', Summary:'Samenvatting', Overview:'Overzicht',
    'Customer and document summary':'Samenvatting van klant en document', 'Uses remote access':'Gebruikt externe toegang',
    'Uses cloud services':'Gebruikt clouddiensten', 'Verified remote-access controls':'Geverifieerde maatregelen voor externe toegang',
    'Verified cloud controls':'Geverifieerde cloudmaatregelen', 'Remote access':'Externe toegang', 'Cloud services':'Clouddiensten',
    'Invoice lines':'Factuurregels', 'Quote lines':'Offerteregels', Description:'Omschrijving', Amount:'Bedrag', Total:'Totaal',
};
/** @type {Record<string, string>} */
const DUTCH_INSTRUCTIONS = {
    security:'Beschrijf de klantomgeving, toepasselijke maatregelen, verantwoordelijkheden en open acties. Claim geen certificering of geïmplementeerde maatregelen zonder aangeleverd bewijs.',
    proposal:'Beschrijf de klantbehoefte, voorgestelde scope, resultaten, uitsluitingen, prijs en vervolgstappen.',
    invoice:'Gebruik aangeleverde factuurnummers, datums, factuurregels, belastingen en totalen. Verzin geen bank- of belastinggegevens.',
    letter:'Gebruik een duidelijke aanhef, een beknopt doel, de inhoud en een afsluiting.',
    report:'Begin met een managementsamenvatting, gevolgd door bevindingen, bewijs en aanbevelingen.',
};
// The help line under each field, for the person filling it in: [English, Dutch], by field key. What the
// assistant must not do (invent customer facts) is said once, in the template's own instructions (NO_INVENTING).
/** @type {Record<string, [string, string]>} */
const PAGE_HELP = {
    'customer.name': ['Who this is for: a company or a person.', 'Voor wie dit is: een bedrijf of een persoon.'],
    date: ['The date printed on the document.', 'De datum die op het document staat.'],
    summary: ['A few sentences about what this document is about.', 'Een paar zinnen over waar dit document over gaat.'],
    remoteAccess: ['Does the customer work remotely, for example through a VPN?', 'Werkt de klant op afstand, bijvoorbeeld via een VPN?'],
    cloudServices: ['Does the customer use online services such as Microsoft 365?', 'Gebruikt de klant online diensten zoals Microsoft 365?'],
    remoteControls: ['The measures that protect working remotely, as the customer confirmed them.', 'De maatregelen die werken op afstand beschermen, zoals de klant ze bevestigde.'],
    cloudControls: ['The measures that protect the online services, as the customer confirmed them.', 'De maatregelen die de online diensten beschermen, zoals de klant ze bevestigde.'],
    lines: ['One row per product or service, with its price.', 'Eén regel per product of dienst, met de prijs.'],
    description: ['What is delivered.', 'Wat er geleverd wordt.'],
    amount: ['The price of this row.', 'De prijs van deze regel.'],
    total: ['Added up from the line items: you do not fill this in.', 'Opgeteld uit de regels: dit vul je niet zelf in.'],
};
/** @type {Record<string, [string, string]>} */
const DECK_HELP = {
    title: ['The title on the first slide.', 'De titel op de eerste slide.'],
    subtitle: ['A short line under the title.', 'Een korte regel onder de titel.'],
    'customer.name': ['Who the presentation is for.', 'Voor wie de presentatie is.'],
    date: ['The date shown on the slides.', 'De datum op de slides.'],
    revenue: ['The revenue as you want it shown, for example €1.2M.', 'De omzet zoals je die wilt tonen, bijvoorbeeld € 1,2 mln.'],
    revenueDelta: ['How the revenue changed, for example +12%.', 'Hoe de omzet veranderde, bijvoorbeeld +12%.'],
    customers: ['The number of customers.', 'Het aantal klanten.'],
    satisfaction: ['A satisfaction score, for example 8.4.', 'Een tevredenheidscijfer, bijvoorbeeld 8,4.'],
    accounts: ['The biggest accounts, one per row.', 'De grootste accounts, één per regel.'],
    name: ['The name of the account.', 'De naam van het account.'],
    amount: ['The revenue from this account.', 'De omzet van dit account.'],
    change: ['How it changed, for example +5%.', 'Hoe het veranderde, bijvoorbeeld +5%.'],
    summary: ['Why this project starts, in a few sentences.', 'Waarom dit project start, in een paar zinnen.'],
};
const NO_INVENTING = [' Use only facts the user supplied; never invent customer details.', ' Gebruik alleen gegevens die de gebruiker gaf; verzin nooit klantgegevens.'];
/**
 * A starter field: its label in the starter's language and the help line people read.
 * @param {Record<string, [string, string]>} help @param {(text: string) => string} t @param {boolean} nl
 */
const fieldMaker = (help, t, nl) =>
    /** @param {string} key @param {string} label @param {string} [type] @param {boolean} [required] */
    (key, label, type = 'text', required = true) => ({ key, label: t(label), type, required, summary: help[key]?.[nl ? 1 : 0] || '' });
function starters(locale = 'en') {
    return [...pageStarters(locale), ...deckStarters(locale)];
}
/**
 * @param {string} [locale]
 */
function pageStarters(locale = 'en') {
    const nl = String(locale).startsWith('nl');
    /**
     * @param {string} text
     */
    const t = text => nl ? DUTCH[text] || text : text;
    const p = fieldMaker(PAGE_HELP, t, nl);
    return TYPES.map(([id, englishName, docType, englishInstructions]) => {
        const name = t(englishName), instructions = (nl ? DUTCH_INSTRUCTIONS[id] : englishInstructions) + NO_INVENTING[nl ? 1 : 0];
        const parameters = [p('customer.name', 'Customer name'), p('date', 'Document date', 'date'), p('summary', 'Summary')];
        const sections = [{ id: 'overview', title: t('Overview'), summary: t('Customer and document summary'), condition: null }];
        let bodyHtml = `<header class="doc-header"><div class="doc-logo"></div><p>${name} · {{date}}</p></header><h1>${name}</h1><section data-doc-section="overview"><h2>{{customer.name}}</h2><p>{{summary}}</p></section>`;
        if (id === 'security') {
            parameters.push(p('remoteAccess', 'Uses remote access', 'boolean'), p('cloudServices', 'Uses cloud services', 'boolean'), p('remoteControls', 'Verified remote-access controls'), p('cloudControls', 'Verified cloud controls'));
            for (const [sid, title, key, text] of [['remote', 'Remote access', 'remoteAccess', 'remoteControls'], ['cloud', 'Cloud services', 'cloudServices', 'cloudControls']]) {
                sections.push({ id: sid, title:t(title), summary: nl ? `Van toepassing bij gebruik van ${t(title).toLowerCase()}` : `Applies when ${title.toLowerCase()} is used`, condition: { parameter: key, operator: 'equals', value: true } });
                bodyHtml += `<section data-doc-section="${sid}"><h2>${t(title)}</h2><p>{{${text}}}</p></section>`;
            }
        } else if (id === 'invoice' || id === 'proposal') {
            // In English both read "Line items"; in Dutch a quote has offerteregels, never factuurregels.
            const linesLabel = nl ? (id === 'invoice' ? 'Invoice lines' : 'Quote lines') : 'Line items';
            parameters.push({ ...p('lines', linesLabel, 'list'), fields: [p('description', 'Description'), p('amount', 'Amount', 'number')] },
                // The total is worked out from the rows (documentContract.js applyCalculations), never typed.
                { ...p('total', 'Total', 'number', false), calculate: { op: 'sum', list: 'lines', field: 'amount' } });
            bodyHtml += `<table><thead><tr><th>${t('Description')}</th><th>${t('Amount')}</th></tr></thead><tbody>{{#each lines}}<tr><td>{{description}}</td><td>{{amount}}</td></tr>{{/each}}</tbody></table><p class="doc-total">${t('Total')}: {{total}}</p>`;
        }
        bodyHtml += '<footer class="doc-footer">{{customer.name}} · {{date}}</footer>';
        return { id, name, docType, description: instructions, kind: 'template', bodyHtml,
            css: 'h1 { font-size: 28pt; border-bottom: 3px solid var(--doc-accent); padding-bottom: 12pt; } section { margin: 20pt 0; } table { width: 100%; border-collapse: collapse; margin: 12pt 0; } th,td { padding: 8pt; text-align:left; border-bottom:1px solid #ddd; } .doc-total { margin-top: 12pt; text-align: right; font-weight: 600; } .doc-footer { margin-top:24pt; font-size:9pt; color:var(--doc-muted); }',
            settings: { locale:nl?'nl':'en', contract: { schemaVersion: 1, instructions, parameters, sections }, design: { preset: 'neutral' }, autoName: { base: name } } };
    });
}
// ── Presentations ──────────────────────────────────────────────────────
//
// A presentation starter is an OUTLINE (core/documents/deckModel.js grammar)
// with the same {{placeholders}} a document has, so an automation can fill it per
// run. The look is left to the house style: `settings.deck` stays empty.

/** @type {Record<string, string>} */
const DECK_DUTCH = {
    'Pitch deck':'Pitchpresentatie', 'Quarterly review':'Kwartaalrapportage', 'Project kick-off':'Projectkick-off',
    'Presentation title':'Titel van de presentatie', Subtitle:'Ondertitel', Customer:'Klant', Date:'Datum',
    'The challenge':'De uitdaging', 'What we offer':'Wat wij bieden', 'Results':'Resultaten', 'Next steps':'Vervolgstappen', 'Thank you':'Bedankt',
    'Fast':'Snel', 'Live within weeks, not quarters.':'Binnen weken live, niet binnen kwartalen.', 'Safe':'Veilig', 'Your data stays on your own servers.':'Uw data blijft op uw eigen servers.',
    'Proven':'Bewezen', 'Built with customers like you.':'Gebouwd met klanten zoals u.', 'Kick-off — goals and scope':'Kick-off — doelen en scope',
    'Build — weekly demos':'Bouw — wekelijkse demo\u2019s', 'Go-live — training and handover':'Livegang — training en overdracht',
    'Let\u2019s build it together.':'Laten we het samen bouwen.', 'Highlights':'Hoogtepunten', 'Revenue':'Omzet', 'Customers':'Klanten', 'Satisfaction':'Tevredenheid',
    'Revenue per month':'Omzet per maand', 'Costs':'Kosten', 'Top accounts':'Grootste accounts', 'Account':'Account', 'Amount':'Bedrag', 'Change':'Verandering',
    'Outlook':'Vooruitblik', 'What went well':'Wat ging goed', 'What we change':'Wat we anders doen', 'Why':'Waarom', 'Goals':'Doelen', 'Team':'Team', 'Approach':'Aanpak',
    'Discover — interviews and data':'Ontdekken — interviews en data', 'Design — prototype and review':'Ontwerpen — prototype en review', 'Deliver — build, test, go live':'Opleveren — bouwen, testen, live',
    'Questions?':'Vragen?', 'Scope':'Scope', 'Timeline':'Planning', 'Risks':'Risico\u2019s',
};
/** @type {Record<string, string[]>} */
const DECK_INSTRUCTIONS = {
    pitch: ['Sell the outcome, not the feature list: one problem, one answer, proof, next steps. Keep the customer\u2019s own words.',
        'Verkoop het resultaat, niet de functielijst: \u00e9\u00e9n probleem, \u00e9\u00e9n antwoord, bewijs, vervolgstappen. Gebruik de woorden van de klant.'],
    review: ['Lead with the numbers: KPI tiles first, then the chart, then what changes. Every figure comes from supplied data; never estimate.',
        'Begin met de cijfers: eerst KPI-tegels, dan de grafiek, dan wat er verandert. Elk getal komt uit aangeleverde data; schat nooit.'],
    kickoff: ['Align the room: why, goals, who, how, when, and the risks you already see. Short slides; the discussion is the point.',
        'Zet iedereen op \u00e9\u00e9n lijn: waarom, doelen, wie, hoe, wanneer en de risico\u2019s die je al ziet. Korte slides; het gesprek is het doel.'],
};

/**
 * @param {string} [locale]
 */
function deckStarters(locale = 'en') {
    const nl = String(locale).startsWith('nl');
    /**
     * @param {string} text
     */
    const t = (text) => (nl ? DECK_DUTCH[text] || text : text);
    const p = fieldMaker(DECK_HELP, t, nl);
    const cover = `# {{title}}\n\n{{subtitle}}\n\n`;
    const closing = `## ${t('Thank you')}\n<!-- layout: closing -->\n{{customer.name}} \u00b7 {{date}}\n`;
    const decks = [
        ['deck-pitch', 'Pitch deck', 'pitch', `${cover}## ${t('The challenge')}\n- \u2026\n- \u2026\n\n## ${t('What we offer')}\n### ${t('Fast')} {icon: rocket}\n${t('Live within weeks, not quarters.')}\n### ${t('Safe')} {icon: shield}\n${t('Your data stays on your own servers.')}\n### ${t('Proven')} {icon: badge-check}\n${t('Built with customers like you.')}\n\n## ${t('Next steps')}\n<!-- layout: timeline -->\n- ${t('Kick-off — goals and scope')}\n- ${t('Build — weekly demos')}\n- ${t('Go-live — training and handover')}\n\n## ${t('Thank you')}\n<!-- layout: closing -->\n${t('Let\u2019s build it together.')} \u00b7 {{customer.name}}\n`],
        ['deck-review', 'Quarterly review', 'review', `${cover}## ${t('Highlights')}\n\`\`\`stats\n{{revenue}} | ${t('Revenue')} | {{revenueDelta}} | trending-up\n{{customers}} | ${t('Customers')} | | users\n{{satisfaction}} | ${t('Satisfaction')} | | star\n\`\`\`\n\n## ${t('Revenue per month')}\n\`\`\`chart\ntype: column\nlabels: Jan, Feb, Mar\n${t('Revenue')}: 0, 0, 0\n${t('Costs')}: 0, 0, 0\n\`\`\`\n\n## ${t('Top accounts')}\n| ${t('Account')} | ${t('Amount')} | ${t('Change')} |\n|---|---|---|\n{{#each accounts}}| {{name}} | {{amount}} | {{change}} |\n{{/each}}\n\n## ${t('Outlook')}\n### ${t('What went well')}\n- \u2026\n### ${t('What we change')}\n- \u2026\n\n${closing}`],
        ['deck-kickoff', 'Project kick-off', 'kickoff', `${cover}## ${t('Why')}\n{{summary}}\n\n## ${t('Goals')}\n- \u2026\n- \u2026\n\n## ${t('Approach')}\n<!-- layout: timeline -->\n- ${t('Discover — interviews and data')}\n- ${t('Design — prototype and review')}\n- ${t('Deliver — build, test, go live')}\n\n## ${t('Scope')}\n### ${t('Scope')} {icon: target}\n\u2026\n### ${t('Timeline')} {icon: calendar}\n\u2026\n### ${t('Risks')} {icon: triangle-alert}\n\u2026\n\n## ${t('Questions?')}\n<!-- layout: closing -->\n{{customer.name}} \u00b7 {{date}}\n`],
    ];
    return decks.map(([id, englishName, key, outline]) => {
        const parameters = [p('title', 'Presentation title'), p('subtitle', 'Subtitle', 'text', false), p('customer.name', 'Customer'), p('date', 'Date', 'date')];
        if (key === 'review') {
            parameters.push(p('revenue', 'Revenue'), p('revenueDelta', 'Change', 'text', false), p('customers', 'Customers'), p('satisfaction', 'Satisfaction', 'text', false),
                { ...p('accounts', 'Top accounts', 'list', false), fields: [p('name', 'Account'), p('amount', 'Amount'), p('change', 'Change', 'text', false)] });
        }
        if (key === 'kickoff') parameters.push(p('summary', 'Why'));
        const instructions = DECK_INSTRUCTIONS[key][nl ? 1 : 0] + NO_INVENTING[nl ? 1 : 0];
        return { id, name: t(englishName), docType: 'presentation', description: instructions, kind: 'template', bodyHtml: outline, css: '',
            settings: { locale: nl ? 'nl' : 'en', contract: { schemaVersion: 1, instructions, parameters, sections: [] }, deck: {}, autoName: { base: t(englishName) } } };
    });
}

const guidance = TYPES.map(([, name,, instructions]) => `${name}: ${instructions}`).join('\n');
const deckGuidance = 'Presentation: an outline — "# " title, "## " per slide, "- " bullets, "### " cards with {icon: name}, ```chart and ```stats blocks, <!-- layout: timeline|closing -->, "Notes:" for speaker notes. No HTML, no CSS.';
module.exports = { starters, deckStarters, guidance, deckGuidance };
