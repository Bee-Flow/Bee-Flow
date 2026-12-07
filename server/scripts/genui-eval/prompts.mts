/**
 * The fixed prompts of the generative-UI eval: synthetic, no personal data, Dutch and English mixed.
 * `expect` says whether a good answer shows an interface ('ui') or stays plain text ('text'). `widgets` lists the
 * layer-1 tools that count as the right one in the "widgets" format (any of them).
 */

export interface EvalPrompt {
    id: string;
    lang: 'nl' | 'en';
    kind: string;
    expect: 'ui' | 'text';
    /** Acceptable widget tools in the "widgets" format (ui prompts only). */
    widgets: string[];
    text: string;
}

const GALLERY_NL = [
    'Zoekresultaten (afbeeldingen):',
    '1. /api/storage/file/eval-img-0001 - Windmolen bij zonsondergang (bron: https://example.org/a)',
    '2. /api/storage/file/eval-img-0002 - Tulpenveld in bloei (bron: https://example.org/b)',
    '3. /api/storage/file/eval-img-0003 - Grachtenhuizen in de mist (bron: https://example.org/c)',
    '4. /api/storage/file/eval-img-0004 - Fietsers op een dijk (bron: https://example.org/d)',
].join('\n');

const GALLERY_EN = [
    'Image search results:',
    '1. /api/storage/file/eval-img-0011 - Lighthouse in a storm (source: https://example.org/e)',
    '2. /api/storage/file/eval-img-0012 - Fishing boats in a harbour (source: https://example.org/f)',
    '3. /api/storage/file/eval-img-0013 - Cliffs at low tide (source: https://example.org/g)',
].join('\n');

export const PROMPTS: EvalPrompt[] = [
    { id: 'weather-nl', lang: 'nl', kind: 'weather', expect: 'ui', widgets: ['show_forecast'],
        text: 'Wat wordt het weer in Hillegom de komende dagen? Neem aan: nu 7 graden, bewolkt, wind 4 Bft; morgen 9/3 regen, donderdag 11/4 zon, vrijdag 8/2 buien, zaterdag 6/0 wolkenvelden.' },
    { id: 'weather-en', lang: 'en', kind: 'weather', expect: 'ui', widgets: ['show_forecast'],
        text: 'Show me the forecast for Lisbon: now 18C partly cloudy, tomorrow 20/14 sunny, Wednesday 19/13 light rain, Thursday 17/12 clouds, Friday 21/14 sunny.' },
    { id: 'compare-laptops-en', lang: 'en', kind: 'compare', expect: 'ui', widgets: ['show_comparison', 'show_table'],
        text: 'Compare these three laptops for a student: Aero 14 (EUR 899, 1.2 kg, 14 h battery, 16 GB), Brisk 15 (EUR 749, 1.8 kg, 9 h battery, 8 GB), Cirrus 13 (EUR 1099, 1.0 kg, 18 h battery, 16 GB). Which one would you pick?' },
    { id: 'compare-tools-nl', lang: 'nl', kind: 'compare', expect: 'ui', widgets: ['show_comparison', 'show_table'],
        text: 'Vergelijk drie boekhoudpakketten voor een zzp-er: Kasboek (EUR 9 per maand, facturen, geen btw-aangifte), Ledger Plus (EUR 19, facturen, btw-aangifte, bankkoppeling), Cijfer (EUR 29, alles plus urenregistratie). Wat raad je aan?' },
    { id: 'contact-nl', lang: 'nl', kind: 'contact', expect: 'ui', widgets: ['show_record'],
        text: 'Maak een contactkaart van: Anouk de Vries, inkoper bij Groenhof Verpakkingen, anouk@example.org, +31 20 555 0101, Kerkstraat 12 in Utrecht.' },
    { id: 'company-en', lang: 'en', kind: 'company', expect: 'ui', widgets: ['show_record'],
        text: 'Give me a company card for Northwind Logistics: founded 2009, 240 employees, headquarters in Rotterdam, sector freight forwarding, website https://example.org/northwind, CEO Sam Archer.' },
    { id: 'kpi-nl', lang: 'nl', kind: 'kpi', expect: 'ui', widgets: ['show_stats'],
        text: 'Geef een overzicht van de kerncijfers van deze maand: omzet EUR 128.400 (+6% t.o.v. vorige maand), nieuwe klanten 37 (+12%), openstaande facturen EUR 18.200 (-4%), gemiddelde betaaltermijn 23 dagen (gelijk).' },
    { id: 'kpi-en', lang: 'en', kind: 'kpi', expect: 'ui', widgets: ['show_stats'],
        text: 'Summarise our support numbers at a glance: 412 tickets this week (up 8%), median first response 41 minutes (down 15%), CSAT 94%, backlog 63 tickets (flat).' },
    { id: 'timeline-en', lang: 'en', kind: 'timeline', expect: 'ui', widgets: ['show_timeline'],
        text: 'Lay out the project plan as a timeline: kickoff 3 March, design freeze 28 March, beta 5 May, security review 19 May, launch 9 June, retrospective 23 June.' },
    { id: 'planning-nl', lang: 'nl', kind: 'timeline', expect: 'ui', widgets: ['show_timeline', 'show_list'],
        text: 'Maak een dagplanning voor onze teamdag: 09:00 ontvangst, 09:30 plenaire opening, 10:30 workshops, 12:30 lunch, 14:00 wandeling, 16:00 borrel, 17:30 afsluiting.' },
    { id: 'table-nl', lang: 'nl', kind: 'table', expect: 'ui', widgets: ['show_table'],
        text: 'Zet dit in een tabel: Noord, Q1 120, Q2 135, Q3 128; Zuid, Q1 98, Q2 101, Q3 117; Oost, Q1 77, Q2 80, Q3 95; West, Q1 140, Q2 133, Q3 150 (duizenden euro).' },
    { id: 'table-en', lang: 'en', kind: 'table', expect: 'ui', widgets: ['show_table', 'show_list'],
        text: 'List these invoices in a table with amount and status: INV-1001 EUR 1,250.00 paid; INV-1002 EUR 480.50 overdue; INV-1003 EUR 3,900.00 open; INV-1004 EUR 75.00 paid.' },
    { id: 'chart-en', lang: 'en', kind: 'chart', expect: 'ui', widgets: ['show_chart'],
        text: 'Chart monthly signups for the first half of the year: Jan 120, Feb 150, Mar 180, Apr 170, May 220, Jun 260.' },
    { id: 'chart-nl', lang: 'nl', kind: 'chart', expect: 'ui', widgets: ['show_chart'],
        text: 'Laat in een grafiek zien hoe de kosten zijn verdeeld: huisvesting 38%, personeel 41%, marketing 9%, overig 12%.' },
    { id: 'form-en', lang: 'en', kind: 'form', expect: 'ui', widgets: ['show_record', 'show_list'],
        text: 'I want to book a meeting room. Ask me for what you need: date, start time, number of people and whether I need a projector.' },
    { id: 'form-nl', lang: 'nl', kind: 'form', expect: 'ui', widgets: ['show_record', 'show_list'],
        text: 'Ik wil een klacht indienen over een late levering. Vraag me om wat je nodig hebt: ordernummer, datum van levering en een omschrijving.' },
    { id: 'gallery-nl', lang: 'nl', kind: 'gallery', expect: 'ui', widgets: ['show_gallery'],
        text: `Laat me de beste foto's zien van Nederlandse landschappen.\n\n${GALLERY_NL}` },
    { id: 'gallery-en', lang: 'en', kind: 'gallery', expect: 'ui', widgets: ['show_gallery'],
        text: `Show me pictures of the coast.\n\n${GALLERY_EN}` },
    { id: 'dashboard-en', lang: 'en', kind: 'dashboard', expect: 'ui', widgets: ['show_stats', 'show_chart', 'show_table', 'show_list'],
        text: 'Build me a small sales dashboard: revenue 84k (+5%), pipeline 312k, win rate 27%; revenue per quarter Q1 61k, Q2 70k, Q3 78k, Q4 84k; top deals Acme 40k, Globex 31k, Initech 22k.' },
    { id: 'text-explain-en', lang: 'en', kind: 'text', expect: 'text', widgets: [],
        text: 'Explain in two or three sentences why the sky is blue.' },
    { id: 'text-advice-nl', lang: 'nl', kind: 'text', expect: 'text', widgets: [],
        text: 'Ik twijfel of ik mijn baas moet vragen om een salarisverhoging. Wat zou je me adviseren?' },
    { id: 'text-translate-en', lang: 'en', kind: 'text', expect: 'text', widgets: [],
        text: 'Translate into Dutch: "The meeting has been moved to Thursday afternoon."' },
    { id: 'text-code-en', lang: 'en', kind: 'text', expect: 'text', widgets: [],
        text: 'What is the difference between `let` and `const` in JavaScript?' },
    { id: 'text-fact-nl', lang: 'nl', kind: 'text', expect: 'text', widgets: [],
        text: 'Wat is de hoofdstad van Frankrijk?' },
];
