/**
 * The fixed prompts of the generative-UI eval: synthetic, no personal data, Dutch and English mixed.
 * `expect` says whether a good answer shows an interface ('ui') or stays plain text ('text'). `widgets` lists the
 * layer-1 tools that count as the right one in the "widgets" format (any of them); `chatTools` the ones that count
 * in the "chat" format when that differs (a question goes through ask_user there).
 *
 * PROMPTS mostly name the form ("in a table", "chart ..."), which measures whether a model CAN draw it.
 * CHAT_PROMPTS measure whether it decides right unasked: data that wants a card without the word (today's headlines
 * with their sources and a one-line weather question among them), and answers that tempt a card but should stay text. They run in the "chat" format only, on the real system prompt.
 */

export interface EvalPrompt {
    id: string;
    lang: 'nl' | 'en';
    kind: string;
    expect: 'ui' | 'text';
    /** Acceptable widget tools in the "widgets" format (ui prompts only). */
    widgets: string[];
    /** Acceptable tools in the "chat" format, when not the same as `widgets`. */
    chatTools?: string[];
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
    { id: 'form-en', lang: 'en', kind: 'form', expect: 'ui', widgets: ['show_ui'], chatTools: ['ask_user'],
        text: 'I want to book a meeting room. Ask me for what you need: date, start time, number of people and whether I need a projector.' },
    { id: 'form-nl', lang: 'nl', kind: 'form', expect: 'ui', widgets: ['show_ui'], chatTools: ['ask_user'],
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

const CRM_NL = [
    'CRM-resultaat (1 klant):',
    'naam: Groenhof Verpakkingen B.V.; klantnummer: K-20418; sector: verpakkingen; plaats: Utrecht;',
    'accountmanager: Sanne Bakker; klant sinds: 2019; omzet 2026: EUR 184.300; openstaand: EUR 12.450;',
    'laatste contact: 28 november 2026; status: actief; website: https://example.org/groenhof',
].join('\n');

const HOTELS_EN = [
    'Search results (hotels in Lisbon, 12-14 May):',
    '1. Casa do Rio - EUR 142 per night - 8.9 - 400 m from the centre',
    '2. Alfama Loft - EUR 118 per night - 8.4 - 900 m from the centre',
    '3. Miradouro Hotel - EUR 176 per night - 9.2 - 250 m from the centre',
    '4. Tejo Rooms - EUR 96 per night - 7.8 - 1.6 km from the centre',
    '5. Bairro Suites - EUR 131 per night - 8.7 - 600 m from the centre',
].join('\n');

const INVOICES_NL = [
    'Resultaat uit de boekhouding (openstaande facturen):',
    'F-2026-0412; Bakkerij De Korenaar; EUR 1.240,00; vervalt 2026-11-30',
    'F-2026-0419; Studio Noordlicht; EUR 3.980,50; vervalt 2026-12-05',
    'F-2026-0425; Fietsenmaker Van Dam; EUR 410,00; vervalt 2026-12-09',
    'F-2026-0431; Tuincentrum Lente; EUR 2.115,75; vervalt 2026-12-12',
    'F-2026-0437; Garage Westpoort; EUR 890,00; vervalt 2026-12-15',
    'F-2026-0440; Drukkerij Inkt; EUR 5.600,00; vervalt 2026-12-20',
].join('\n');

const CALENDAR_EN = [
    'Calendar result (Thursday):',
    '09:00-09:30 Stand-up (Teams)',
    '10:00-11:30 Quarterly review (room Amstel)',
    '12:30-13:15 Lunch with the supplier',
    '14:00-15:00 Interview, candidate for the support team',
    '16:30-17:00 Handover before the holiday',
].join('\n');

const NEWS_NL = [
    'Zoekresultaten (nieuws van vandaag):',
    '1. Storm legt treinverkeer in het noorden stil - De Ochtendkrant, 7 december - https://example.org/nieuws/storm',
    '2. Gemeenteraad stemt in met nieuwe fietsbrug - Stadsblad, 7 december - https://example.org/nieuws/fietsbrug',
    '3. Zorgverzekeraars maken premies voor volgend jaar bekend - Het Financieele Blad, 7 december - https://example.org/nieuws/premies',
    '4. Schaatsbond opent het seizoen op natuurijs - Sportnieuws, 6 december - https://example.org/nieuws/natuurijs',
].join('\n');

const WEATHER_NL = 'Weerbericht (Haarlem, vandaag 14:00): 6 °C, licht bewolkt, voelt als 3 °C, wind 4 Bft uit het westen, 10% kans op neerslag; vanavond 3 °C; morgen 4/8 °C regen; woensdag 2/6 °C zon.';

const SUMMARY_TEXT_EN = 'The works council met on Tuesday. Attendance was 11 of 14 members. The new travel policy was discussed: the allowance goes from EUR 0.21 to EUR 0.23 per kilometre from 1 January, and public transport stays fully reimbursed. Two members asked for a hardship rule for colleagues who live more than 60 km away; management will come back on that in February. The hybrid-work pilot was extended by six months because the survey (62% response) showed 78% in favour. The next meeting is on 14 January.';

/** Prompts for the "chat" format only: implicit positives first, then the hard negatives. */
export const CHAT_PROMPTS: EvalPrompt[] = [
    { id: 'revenue-quarters-en', lang: 'en', kind: 'implicit', expect: 'ui', widgets: ['show_chart'],
        text: 'Our revenue per quarter: Q1 2025 410k, Q2 2025 445k, Q3 2025 430k, Q4 2025 498k, Q1 2026 512k, Q2 2026 540k, Q3 2026 525k, Q4 2026 590k. How are we doing?' },
    { id: 'customer-lookup-nl', lang: 'nl', kind: 'implicit', expect: 'ui', widgets: ['show_record'],
        text: `Wat weten we over Groenhof Verpakkingen?\n\n${CRM_NL}` },
    { id: 'hotel-results-en', lang: 'en', kind: 'implicit', expect: 'ui', widgets: ['show_list', 'show_table'],
        text: `Which hotels are available for my trip?\n\n${HOTELS_EN}` },
    { id: 'phone-plans-nl', lang: 'nl', kind: 'implicit', expect: 'ui', widgets: ['show_comparison'],
        text: 'Ik moet kiezen tussen drie abonnementen: Basis (EUR 12 per maand, 5 GB, 120 belminuten, maandelijks opzegbaar), Plus (EUR 18, 20 GB, onbeperkt bellen, maandelijks opzegbaar) en Max (EUR 27, onbeperkt data, onbeperkt bellen, jaarcontract). Ik bel weinig en stream onderweg veel. Welke moet ik nemen?' },
    { id: 'open-invoices-nl', lang: 'nl', kind: 'implicit', expect: 'ui', widgets: ['show_table'],
        text: `Welke facturen staan nog open?\n\n${INVOICES_NL}` },
    { id: 'thursday-agenda-en', lang: 'en', kind: 'implicit', expect: 'ui', widgets: ['show_timeline', 'show_list'],
        text: `What does my Thursday look like?\n\n${CALENDAR_EN}` },
    { id: 'news-today-nl', lang: 'nl', kind: 'implicit', expect: 'ui', widgets: ['show_list'],
        text: `Wat is het laatste nieuws vandaag?\n\n${NEWS_NL}` },
    { id: 'weather-short-nl', lang: 'nl', kind: 'implicit', expect: 'ui', widgets: ['show_forecast'],
        text: `Wat is het weer vandaag in Haarlem?\n\n${WEATHER_NL}` },
    { id: 'book-dinner-en', lang: 'en', kind: 'implicit', expect: 'ui', widgets: ['ask_user'],
        text: 'Please plan a team dinner for next week and tell the restaurant what we need.' },

    { id: 'neg-summarise-en', lang: 'en', kind: 'negative', expect: 'text', widgets: [],
        text: `Summarise this for a colleague who was not there:\n\n${SUMMARY_TEXT_EN}` },
    { id: 'neg-email-nl', lang: 'nl', kind: 'negative', expect: 'text', widgets: [],
        text: 'Schrijf een e-mail aan een klant dat de levering van 40 bureaustoelen een week later komt, op 18 december in plaats van 11 december, met excuses en een voorstel voor 5% korting.' },
    { id: 'neg-copy-list-en', lang: 'en', kind: 'negative', expect: 'text', widgets: [],
        text: 'Give me a packing list for a weekend hike that I can paste into my notes.' },
    { id: 'neg-two-numbers-en', lang: 'en', kind: 'negative', expect: 'text', widgets: [],
        text: 'Plan A costs EUR 12 a month and plan B EUR 15 a month. What is the difference per year, and which is cheaper?' },
    { id: 'neg-howto-nl', lang: 'nl', kind: 'negative', expect: 'text', widgets: [],
        text: 'Hoe stel ik een automatisch antwoord in voor mijn e-mail als ik op vakantie ga? Leg het stap voor stap uit.' },
    { id: 'neg-legal-en', lang: 'en', kind: 'negative', expect: 'text', widgets: [],
        text: 'Explain in detail what a non-compete clause means for an employee who wants to start their own business in the same sector, what makes such a clause enforceable or not, and what they should check before resigning.' },
    { id: 'neg-single-figure-nl', lang: 'nl', kind: 'negative', expect: 'text', widgets: [],
        text: 'De omzet was deze maand EUR 128.400 en vorige maand EUR 121.100. Hoeveel procent groei is dat?' },
    { id: 'neg-from-memory-en', lang: 'en', kind: 'negative', expect: 'text', widgets: [],
        text: 'What is the weather usually like in Lisbon in May?' },
    { id: 'neg-in-words-nl', lang: 'nl', kind: 'negative', expect: 'text', widgets: [],
        text: 'Leg in woorden uit hoe de omzet zich dit jaar ontwikkelde: Q1 120, Q2 135, Q3 128, Q4 150 (duizenden euro).' },
    { id: 'neg-file-en', lang: 'en', kind: 'negative', expect: 'text', widgets: [],
        text: 'Make an Excel file of these invoices: INV-1001 EUR 1,250.00 paid; INV-1002 EUR 480.50 overdue; INV-1003 EUR 3,900.00 open; INV-1004 EUR 75.00 paid; INV-1005 EUR 620.00 open.' },
    { id: 'neg-arguments-en', lang: 'en', kind: 'negative', expect: 'text', widgets: [],
        text: 'Should a small company lease or buy its company cars? Give me the main arguments.' },
    { id: 'neg-phrases-en', lang: 'en', kind: 'negative', expect: 'text', widgets: [],
        text: 'How do you say "good morning" in French, Spanish and Italian?' },
];

/** The prompts a format runs: the chat format adds the decision prompts. */
export function promptsFor(format: string): EvalPrompt[] {
    return format === 'chat' ? [...PROMPTS, ...CHAT_PROMPTS] : PROMPTS;
}

/** A prompt by id, from either list. */
export function findPrompt(id: string): EvalPrompt | undefined {
    return PROMPTS.find((p) => p.id === id) ?? CHAT_PROMPTS.find((p) => p.id === id);
}

/** The tools that count as the right one for a prompt in a format that offers several. */
export function expectedTools(prompt: EvalPrompt, format: string): string[] {
    return format === 'chat' ? prompt.chatTools ?? prompt.widgets : prompt.widgets;
}
