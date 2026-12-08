// @typecheck strict
/**
 * Organisations that are public knowledge, not personal data.
 *
 * The Organization detector cannot tell "the customer we are discussing" from
 * "the software vendor everyone uses". So a pasted meeting transcript came back
 * with Microsoft, PostNL, Coca-Cola, Capgemini and Power BI each behind an
 * [organization_N] token. That costs real money twice over: the model loses the
 * context it needs to answer well ("[organization_11] licence renewal" means
 * nothing), and the user is shown a mapping table full of names that were never
 * confidential.
 *
 * There is no privacy gain to weigh against it. A listed-company name is not
 * personal data under the GDPR, and none of these is a Bee Flow customer whose
 * relationship needs protecting.
 *
 * ── Rules for this list ───────────────────────────────────────────────────
 *  - Only entries that are unambiguously PUBLIC: listed companies, household
 *    brands, government bodies, and widely-used software products.
 *  - NEVER a name that could plausibly be somebody's employer-as-a-secret,
 *    i.e. anything niche, regional, or B2B-obscure. When in doubt, leave it
 *    out — the cost of omitting an entry is one extra token; the cost of a
 *    wrong entry is an unredacted client name.
 *  - Never personal names, and never applied to the Person category.
 *  - Organisations are matched on their NORMALISED form (case, punctuation and
 *    whitespace removed), so "Coca-Cola", "coca cola" and "CocaCola" all match
 *    one entry. Matching is exact on that form, never substring: "Shell" must
 *    not allowlist "Shell Advies BV".
 *
 * An organisation can switch this list off entirely, and can add its own
 * never-redact terms alongside it — see allowTerms.js.
 */

const PUBLIC_ORGANISATIONS = [
    // Big tech / cloud / SaaS people name constantly in work conversations
    'Microsoft', 'Microsoft 365', 'Office 365', 'Azure', 'Teams', 'SharePoint',
    'OneDrive', 'Outlook', 'Power BI', 'Power Automate', 'Dynamics 365',
    'Google', 'Google Cloud', 'Google Workspace', 'Gmail', 'YouTube', 'Android',
    'Apple', 'iCloud', 'macOS', 'iOS', 'Amazon', 'AWS', 'Amazon Web Services',
    'Meta', 'Facebook', 'Instagram', 'WhatsApp', 'LinkedIn', 'X', 'Twitter',
    'IBM', 'Oracle', 'SAP', 'Salesforce', 'Adobe', 'Cisco', 'Dell', 'HP',
    'Hewlett-Packard', 'Lenovo', 'Intel', 'AMD', 'NVIDIA', 'Samsung', 'Sony',
    'Siemens', 'Philips', 'Bosch', 'Huawei', 'Qualcomm', 'Broadcom',
    'OpenAI', 'ChatGPT', 'Anthropic', 'Claude', 'Mistral', 'Hugging Face',
    'GitHub', 'GitLab', 'Atlassian', 'Jira', 'Confluence', 'Slack', 'Zoom',
    'Notion', 'Figma', 'Canva', 'Dropbox', 'Docker', 'Kubernetes', 'Red Hat',
    'VMware', 'Citrix', 'Fortinet', 'Palo Alto Networks', 'Cloudflare', 'Scaleway',
    'Nextcloud', 'WordPress', 'Shopify', 'Stripe', 'PayPal', 'Adyen', 'Mollie',
    'Exact', 'AFAS', 'Twinfield', 'Visma', 'Unit4', 'TOPdesk', 'Zendesk', 'vPlan', 'Firebird', 'Syntess', 'Frappe', '2BA',
    'HubSpot', 'Mailchimp', 'Trello', 'Asana', 'Monday.com', 'ServiceNow',

    // A vendor named together with its product or its legal form, which the detector reads as ONE organisation.
    // Matching is exact, so each combination is listed; only combinations everyone knows.
    'Microsoft Teams', 'Microsoft Copilot', 'Microsoft Azure', 'Microsoft Office', 'Microsoft Word', 'Microsoft Excel',
    'Microsoft Outlook', 'Microsoft Windows', 'Microsoft Corporation', 'Windows',
    'Google Gemini', 'Google Maps', 'Google Chrome', 'Google Drive', 'Google Docs', 'Google Search', 'Google LLC', 'Alphabet',
    'OpenAI ChatGPT', 'GitHub Copilot', 'Apple Inc', 'Apple iPhone', 'iPhone', 'Amazon Alexa', 'Meta AI', 'Meta Platforms',

    // The products and plans of those vendors as they are named in a comparison or a price question, each as the
    // whole name (exact match: a name with more words is another name).
    'ChatGPT Team', 'ChatGPT Teams', 'ChatGPT Business', 'ChatGPT Enterprise', 'ChatGPT Plus', 'ChatGPT Pro', 'ChatGPT Edu', 'ChatGPT Go',
    'OpenAI API', 'OpenAI Codex',
    'Copilot', 'Copilot Pro', 'Copilot Chat', 'Copilot Studio', 'Microsoft 365 Copilot', 'Microsoft 365 Copilot Chat', 'Microsoft Copilot Pro',
    'Microsoft Copilot Studio', 'Microsoft 365 Business Basic', 'Microsoft 365 Business Standard', 'Microsoft 365 Business Premium',
    'Microsoft 365 E3', 'Microsoft 365 E5', 'Microsoft 365 Personal', 'Microsoft 365 Family', 'Microsoft PowerPoint', 'Microsoft OneDrive',
    'Microsoft SharePoint', 'Microsoft Power BI', 'Microsoft Power Automate', 'Microsoft Dynamics 365', 'Microsoft Edge', 'Microsoft Entra',
    'Microsoft Entra ID', 'Microsoft Intune', 'Microsoft Defender', 'Microsoft Bing', 'Bing', 'PowerPoint',
    'Gemini', 'Gemini Pro', 'Gemini Advanced', 'Gemini Business', 'Gemini Enterprise', 'Google Gemini Advanced', 'Google AI Pro', 'Google AI Ultra',
    'Google Workspace Business Starter', 'Google Workspace Business Standard', 'Google Workspace Business Plus', 'Google Workspace Enterprise',
    'Google One', 'Google Meet', 'Google Calendar', 'Google Sheets', 'Google Slides', 'Google Analytics', 'Google Ads', 'Google Play',
    'Google Pixel', 'Google Cloud Platform', 'NotebookLM',
    'Anthropic Claude', 'Claude Pro', 'Claude Enterprise', 'Claude Code', 'Mistral AI', 'Mistral Le Chat',
    'GitHub Copilot Business', 'GitHub Copilot Enterprise', 'GitHub Enterprise', 'GitHub Actions', 'Notion AI',
    'Apple Intelligence', 'Apple Watch', 'Apple Music', 'Apple Pay', 'iPad', 'MacBook', 'Amazon Prime', 'Amazon Bedrock',
    'Adobe Acrobat', 'Adobe Photoshop', 'Adobe Creative Cloud', 'Adobe Firefly', 'Photoshop',

    // IT services / consulting (public, and named as vendors not as clients)
    'Capgemini', 'Accenture', 'Deloitte', 'KPMG', 'PwC', 'EY', 'McKinsey',
    'Infosys', 'Cognizant', 'Atos', 'Sopra Steria', 'Ordina', 'Centric',
    'CGI', 'TCS', 'Tata Consultancy Services', 'Wipro',

    // Dutch / Benelux household names
    'PostNL', 'DHL', 'UPS', 'FedEx', 'DPD', 'GLS',
    'ING', 'Rabobank', 'ABN AMRO', 'SNS', 'Bunq', 'Knab', 'Triodos',
    'Achmea', 'Aegon', 'NN', 'Nationale-Nederlanden', 'Centraal Beheer',
    'Zilveren Kruis', 'VGZ', 'CZ', 'Menzis', 'DSW',
    'KPN', 'Ziggo', 'VodafoneZiggo', 'Vodafone', 'T-Mobile', 'Odido',
    'Albert Heijn', 'Jumbo', 'Lidl', 'Aldi', 'Plus', 'Coop', 'Dirk',
    'Bol', 'Bol.com', 'Coolblue', 'Wehkamp', 'Zalando', 'Amazon.nl',
    'Shell', 'BP', 'Total', 'TotalEnergies', 'Eneco', 'Vattenfall', 'Essent',
    'Heineken', 'Grolsch', 'Bavaria', 'Unilever', 'Friesland Campina', 'Ahold',
    'Ahold Delhaize', 'Randstad', 'Adecco', 'Manpower', 'Tempo-Team',
    'NS', 'ProRail', 'Schiphol', 'KLM', 'Transavia', 'Connexxion', 'Arriva',
    'ANWB', 'Rijkswaterstaat', 'Belastingdienst', 'UWV', 'SVB', 'KvK',
    'Kamer van Koophandel', 'RDW', 'CBS', 'RIVM', 'DUO', 'Kadaster',

    // Countries and unions of countries, when the detector reads one as an
    // organisation ("the prime minister of the Netherlands"): a question about
    // public affairs must reach the model with its subject in it.
    'Nederland', 'Netherlands', 'The Netherlands', 'Holland', 'België', 'Belgium', 'Luxemburg', 'Luxembourg',
    'Duitsland', 'Germany', 'Frankrijk', 'France', 'Verenigd Koninkrijk', 'United Kingdom', 'UK', 'Groot-Brittannië', 'Great Britain',
    'Engeland', 'England', 'Ierland', 'Ireland', 'Spanje', 'Spain', 'Portugal', 'Italië', 'Italy', 'Oostenrijk', 'Austria',
    'Zwitserland', 'Switzerland', 'Denemarken', 'Denmark', 'Zweden', 'Sweden', 'Noorwegen', 'Norway', 'Finland', 'IJsland', 'Iceland',
    'Polen', 'Poland', 'Tsjechië', 'Czechia', 'Hongarije', 'Hungary', 'Roemenië', 'Romania', 'Bulgarije', 'Bulgaria',
    'Griekenland', 'Greece', 'Turkije', 'Turkey', 'Oekraïne', 'Ukraine', 'Rusland', 'Russia',
    'Verenigde Staten', 'United States', 'USA', 'VS', 'Amerika', 'America', 'Canada', 'Mexico', 'Brazilië', 'Brazil', 'Argentinië', 'Argentina',
    'China', 'Japan', 'India', 'Zuid-Korea', 'South Korea', 'Indonesië', 'Indonesia', 'Australië', 'Australia', 'Nieuw-Zeeland', 'New Zealand',
    'Israël', 'Israel', 'Egypte', 'Egypt', 'Marokko', 'Morocco', 'Zuid-Afrika', 'South Africa', 'Suriname', 'Curaçao', 'Aruba',
    'Europese Unie', 'European Union', 'EU', 'Europa', 'Europe', 'Verenigde Naties', 'United Nations', 'VN', 'UN', 'NAVO', 'NATO',

    // Government and parliament, as named in the news
    'Rijksoverheid', 'Kabinet', 'Tweede Kamer', 'Eerste Kamer', 'Staten-Generaal', 'Raad van State', 'Algemene Rekenkamer',
    'Europese Commissie', 'European Commission', 'Europees Parlement', 'European Parliament', 'Europese Raad', 'European Council',
    'Autoriteit Persoonsgegevens', 'AFM', 'DNB', 'De Nederlandsche Bank', 'ECB', 'Europese Centrale Bank', 'European Central Bank',
    'Politie', 'Openbaar Ministerie', 'Hoge Raad', 'Planbureau voor de Leefomgeving', 'CPB', 'KNMI',

    // News media a current-affairs answer cites
    'NOS', 'NU.nl', 'RTL', 'RTL Nieuws', 'NRC', 'de Volkskrant', 'Volkskrant', 'De Telegraaf', 'Telegraaf', 'Trouw', 'AD', 'Algemeen Dagblad',
    'Het Financieele Dagblad', 'FD', 'ANP', 'BBC', 'CNN', 'Reuters', 'Bloomberg', 'The Guardian', 'The New York Times', 'Financial Times',

    // Global consumer brands that turn up as examples
    'Coca-Cola', 'Pepsi', 'Nestlé', 'McDonald\'s', 'Starbucks', 'IKEA',
    'Nike', 'Adidas', 'Puma', 'BMW', 'Mercedes-Benz', 'Volkswagen', 'Audi',
    'Toyota', 'Tesla', 'Ford', 'Renault', 'Peugeot', 'Volvo', 'Netflix',
    'Spotify', 'Disney', 'Booking.com', 'Airbnb', 'Uber', 'Bosch', 'Miele',
];

module.exports = { PUBLIC_ORGANISATIONS };
