# Welke diensten laten een MCP App zien?

**Bee Flow · Onderzoeksdatum 21 december 2026**

Met een MCP App kan een dienst in de chat een diagram, kaart of grafiek laten zien. De gebruiker kan die in de chat bekijken en soms bedienen. Of er een scherm verschijnt, hangt af van de gekozen actie, de rechten van de gebruiker en de instellingen van de organisatie.

De organisatiebibliotheek bevat **59 keuzes**. Bij 25 daarvan kun je zonder eigen sleutel beginnen. Negen bieden persoonlijke aanmelding bij de aanbieder, waaronder twee regio’s van Amplitude. Voor de overige 25 gebruik je een toegangssleutel. Drie van deze diensten, Grafana, n8n en OpenObserve, vragen ook om het adres van je eigen omgeving. Het beleid van de serverbeheerder bepaalt welke keuzes beschikbaar zijn.

De serverbeheerder ziet **72 keuzes**. De twee lijsten delen 50 diensten. De serverbeheerder kan daarnaast twee meegeleverde koppelingen en twintig pakketten met een vaste versie inzetten. De negen persoonlijke aanmeldingen lopen via de organisatiebibliotheek.

## Snel beginnen

Kies als organisatiebeheerder **Beheer → Organisatie → MCP → MCP-servers**. Gebruik de filters **MCP Apps** en **Zonder sleutel**. Voor een eerste proef is **draw.io** geschikt. Kies **Verbinding controleren** en daarna **Volgende**. Kies bij de acties eerst **Geen** en vink vervolgens **Een diagram tonen** (`create_diagram`) aan. Geef alleen de testgroep toegang. Controleer in **Organisatie → Gesprekken** of **Rijke visuals in de chat toestaan** aanstaat. Die instelling staat standaard uit en geldt voor de hele organisatie, ook voor andere visuele antwoorden.

Een groepslid ziet de dienst bij **Instellingen → Koppelingen**. Kies in de chat een agent met toegang en probeer deze vraag met voorbeeldgegevens.

> Laat met draw.io een stroomschema zien met drie stappen. Ontvang een aanvraag, beoordeel die en stuur een antwoord.

Bij **Verbinding controleren** krijgt de aanbieder een verzoek om de lijst met acties en eventueel de lijst met beschikbare schermen. Als aanmelden nodig is, stuurt Bee Flow daarbij het toegangsbewijs mee. De controle voert geen actie uit. Bij gebruik in een gesprek ontvangt de aanbieder de gegevens die nodig zijn voor de gekozen actie. Controleer vooraf of dat mag. Ook een dienst zonder sleutel kan limieten of betaalde functies hebben.

### Hulp bij het kiezen en instellen

Open **Help me een dienst te kiezen**. Schrijf bijvoorbeeld “Ik wil tekeningen van werkprocessen maken zonder een account aan te maken”. De assistent kan alleen diensten uit de toegestane lijst als knop aanbieden. Je kiest zelf de dienst, de acties en de mensen die toegang krijgen.

Tijdens het instellen kun je een vraag stellen of het veld leeg laten voor algemene uitleg over de stap. Laat sleutels, privégegevens en interne adressen weg. **AI-hulp** gebruikt het ingestelde model van je organisatie. Het krijgt de vraag, informatie over de stap en zo nodig aantallen acties of een foutcategorie. De assistent kan zelf geen dienst installeren of rechten wijzigen.

Bij een bekende dienst kun je zoeken in actuele handleidingen aanzetten. De zoekopdracht bestaat uit de naam van de dienst, de documentatiesite en het onderwerp. Je eigen vraag, sleutel en accountnaam gaan niet mee naar de zoekdienst. Alleen resultaten die bij de gecontroleerde documentatie passen, komen als bron in beeld. Als zoeken of AI niet beschikbaar is, kun je verder met de uitleg op het scherm.

## Wat de controle aantoonde

Bij **7 van 25 openbare diensten** verwezen samen **17 van 145 zichtbare acties** naar een interactief scherm. Voor elk van die zeven diensten is ook de bijbehorende schermbron opgevraagd en het bestandsformaat gecontroleerd. De controle heeft geen bedrijfsacties uitgevoerd, geen toegangssleutels gebruikt en geen externe schermcode uitgevoerd. De aantallen zijn een momentopname van de openbare versies.

| Dienst en bron | Wat de gebruiker kan zien | Acties met een scherm |
| --- | --- | --- |
| [draw.io](https://github.com/jgraph/drawio-mcp/tree/main/mcp-app-server) | Diagram of stroomschema | `create_diagram` en `create_semantic_diagram` |
| [Excalidraw](https://github.com/excalidraw/excalidraw-mcp) | Schets of tekening | `create_view` |
| [Mermaid](https://mermaid.ai/docs/ai/mcp-apps-server/v2) | Diagram of overzicht van eigen diagrammen | `display_mermaid` en `list_personal_diagrams`. Voor privé-inhoud kan aanmelding nodig zijn. |
| [Tomorrow.io Weather](https://docs.tomorrow.io/reference/mcp-app) | Weer, luchtkwaliteit, pollen en natuurbrandinformatie | Acht weergaven, waaronder `tio_mcp_apps_show_upcoming` voor de verwachting |
| [CoinGecko Markets](https://claude.com/marketplace/plugins/coingecko) | Marktoverzicht of vergelijking van munten | `get-coin-markets` en `compare-coins` |
| [Etherscan](https://docs.etherscan.io/build-with-ai/mcp#tools) | Overzicht van Ethereum-gegevens | `render_etherscan_widget` |
| [Svelte Docs](https://github.com/sveltejs/ai-tools/blob/main/packages/mcp-server/src/mcp/handlers/tools/playground-link.ts) | Voorbeeld in Svelte Playground | `playground-link` |

**[Firecrawl](https://docs.firecrawl.dev/mcp-server/keyless)** bood twee losse schermen voor gebruik en voortgang aan. Geen van de drie zichtbare acties van deze openbare versie verwees ernaar. De bibliotheek toont daarom *Alleen schermen*.

## De labels lezen

| Label in Bee Flow | Wat is gecontroleerd? |
| --- | --- |
| **Gecontroleerd** | De openbare dienst leverde bij ons onderzoek een actie en een bijbehorende schermbron in het juiste formaat. |
| **Volgens aanbieder** | De handleiding of broncode beschrijft ondersteuning. Dit geldt voor 12 andere diensten in de organisatiebibliotheek en twee lokale pakketten voor serverbeheerders. De geïnstalleerde versie, het abonnement of de gekozen rechten kunnen verschil maken. |
| **Alleen schermen** | De dienst vermeldt een scherm zonder verwijzing vanuit een zichtbare actie. |
| **Gevonden** | De verbindingscontrole vond bij een actie een verwijzing naar een scherm. Bij een geïnstalleerde dienst ziet het groepslid dit label alleen voor ingeschakelde acties. |
| **Geen label** | Ondersteuning is onbekend of er is bij deze controle geen interactieve actie gevonden. |

Voor een bestaande verbinding geeft **Controleren op nieuwe acties** de meest relevante informatie. Nieuwe en gewijzigde acties blijven uit totdat een beheerder ze beoordeelt. Een aanbieder kan dezelfde naam gebruiken voor meerdere adressen. Zo heeft CoinGecko Markets interactieve acties en gaf de afzonderlijke CoinGecko API bij deze controle geen schermkoppeling terug.

## Wat werkt in Bee Flow?

Een ondersteunde chat toont het scherm in een afgeschermd kader naast het gewone antwoord. Als een scherm ontbreekt of te groot is, blijft het antwoord van de actie bruikbaar. De app kan zelf geen extra MCP-acties starten. Het standaardkader blokkeert netwerkverkeer. Daardoor kunnen kaarten, formulieren of knoppen beperkt werken. Alleen een apart ingestelde, geïsoleerde omgeving kan goedgekeurde bronnen toelaten. Als de app een link wil openen of een bericht wil versturen, zie je eerst het adres of het bericht en beslis je zelf.

Volledige werking binnen een klantaccount is niet getest. Test daarom met één kleine groep en een onschadelijk voorbeeld voordat je toegang verbreedt. Gebruik een persoonlijke sleutel met beperkte leesrechten als de aanbieder om een sleutel vraagt. Gebruik alleen het daarvoor bestemde veld voor een sleutel. De AI-hulp kan uitleg geven en op verzoek officiële handleidingen zoeken. De AI kan de verbinding of rechten niet zelf wijzigen.

## Wat andere aanbieders documenteren

De volgende informatie komt uit handleidingen, broncode en gepubliceerde versies. De bronnen geven aan wanneer een scherm te verwachten is. Ze beschrijven ook vervolgacties of externe bronnen die in Bee Flow beperkt kunnen zijn.

| Dienst | Voorbeeld | Voorwaarden en bronnen |
| --- | --- | --- |
| Apify | Zoekresultaten en informatie over taken | [UI mode configuration](https://github.com/apify/apify-mcp-server#ui-mode-configuration) beschrijft standaard automatische herkenning en de twee extra acties `search-actors-widget` en `fetch-actor-details-widget`. De normale zoekacties blijven bestaan. [Broncode](https://github.com/apify/apify-mcp-server/blob/master/src/resources/widgets.ts) gebruikt het MCP Apps-protocol. De dienst kan kosten rekenen voor uitgevoerde taken. |
| Cloudflare | Architectuur van een Worker, databaseviewer en DNS-overzicht | [Cloudflare MCP Apps](https://github.com/cloudflare/mcp/blob/main/docs/mcp-apps.md) en [actuele lijst](https://github.com/cloudflare/mcp/blob/main/src/mcp-apps/registry.ts). Beide modi van `https://mcp.cloudflare.com/mcp` leveren deze schermen aan een geschikte host. Dit bewijst niets voor de aparte Cloudflare Docs-dienst. |
| Context7 Admin | Gebruik, kosten en bibliotheken van een team | [Beheerconsole](https://context7.com/docs/howto/admin-mcp#console), [officiële bron](https://github.com/upstash/context7/blob/master/docs/howto/admin-mcp.mdx#console). Adres `https://admin.mcp.context7.com/mcp`, Bearer-sleutel uit [instellingen](https://context7.com/dashboard?tab=settings). Begin met alleen lezen. `open_console` kan voor gegevens de app-only actie `console_data` nodig hebben. De gewone Context7-documentatieserver is een afzonderlijke dienst. |
| GitHub | Profielkaart, meldingen en formulieren voor voorgestelde wijzigingen | [MCP Apps-configuratie](https://github.com/github/github-mcp-server/blob/main/docs/server-configuration.md#mcp-apps). Standaard ingeschakeld, metadata alleen bij ondersteuning in de client. De beschreven acties zijn `get_me`, `issue_write`, `create_pull_request` en `update_pull_request`. Het hulpmiddel `ui_get` is [alleen voor de app](https://github.com/github/github-mcp-server/blob/main/pkg/github/ui_tools.go). De instelling `mcp_apps_disable_form_deferral` slaat de formulierstap bij schrijven juist over. |
| Hugging Face | Interactieve resultaten van gekoppelde Gradio Spaces | De [officiële connector](https://github.com/huggingface/hf-mcp-server/blob/main/packages/app/src/server/gradio-endpoint-connector.ts) en de [UI-proxy](https://github.com/huggingface/hf-mcp-server/blob/main/packages/app/src/server/utils/proxy-apps.ts) ondersteunen de extensie voor een gekoppelde Space die zelf een MCP App aanbiedt. De proxy herschrijft de URI naar `ui://hf-mcp-proxy/…`. De algemene zoekacties geven die garantie niet. |
| Mapbox | Kaarten en geografische gegevens | [Handleiding voor interactieve kaarten](https://github.com/mapbox/mcp-server/blob/main/servers/mcp-server/docs/render-map-tool.md), [uitleg over de vroegere MCP-UI-implementatie](https://github.com/mapbox/mcp-server/blob/main/servers/mcp-server/docs/mcp-ui.md). `render_map_tool` verzorgt de interactieve kaart. `static_map_image_tool` heeft een viewer. De [hosted dienst](https://github.com/mapbox/mcp-server/blob/main/servers/mcp-server/docs/hosted-mcp-guide.md) kan een openbaar Mapbox-token gebruiken. Kaarttegels vereisen netwerktoegang vanuit de geïsoleerde weergave. Mapbox Docs is een afzonderlijke dienst. |
| PostHog | Interactieve grafieken | [FAQ over de gekozen modus](https://posthog.com/docs/model-context-protocol/faq#choosing-a-tool-mode). De CLI-modus biedt `render-ui` bij geschikte hosts. Een server kan `ui://posthog/…`-bronnen in de lijst verbergen en toch een interactieve weergave leveren. Een persoonlijke sleutel kan tot één project beperkt worden. |
| Sentry | Grafiek van een zoekvraag of foutmelding met periodekeuze | [MCP Apps-ontwerp en acties](https://github.com/getsentry/toolkit/blob/main/design/mcp-apps.md) beschrijft `render_sentry_chart` en `render_issue_chart`. De host kan de bron ook ontvangen als hij de extensie niet heeft aangekondigd. De grafiek is zelfstandig. Wijzigingen van de periode vragen een extra aanroep van dezelfde actie. [Expliciete sleutel](https://github.com/getsentry/toolkit#remote-with-an-explicit-sentry-token) vereist het speciale schema `Sentry-Bearer`. |
| Supabase | Meldingen en formulieren voor projecten en vertakkingen | [UI-pakket](https://github.com/supabase/mcp/tree/main/packages/mcp-ui), [versiecontrole](https://github.com/supabase/mcp/blob/main/packages/mcp-server-supabase/src/apps/index.ts) en [minimale versie](https://github.com/supabase/mcp/blob/main/packages/mcp-server-supabase/src/types.ts). De huidige bron vereist protocol 2026-07-28 en de juiste MIME-capaciteiten in het verzoek. De ontwikkelvlag `experimental_apps` is geen advies voor het publieke adres. Controleer de uitrol per dienst. |
| n8n | Voorbeeld van een werkproces na het aanmaken | [MCP Apps-pakket](https://github.com/n8n-io/n8n/tree/master/packages/%40n8n/mcp-apps), [registratie](https://github.com/n8n-io/n8n/blob/master/packages/cli/src/modules/mcp/mcp.service.ts) en [instelling](https://github.com/n8n-io/n8n/blob/master/packages/%40n8n/config/src/configs/endpoints.config.ts). De versie en `N8N_MCP_APPS_ENABLED` zijn van belang. `create_workflow_from_code` is een schrijfactie. De weergave vraagt gegevens op via `get_workflow_details` en gebruikt een ingesloten frame. |

### Informatie over specifieke adressen en versies

| Dienst | Inrichting | Interactieve mogelijkheden en bewijs |
| --- | --- | --- |
| Tomorrow.io Weather | `https://api.tomorrow.io/v4/weather-intelligence/mcp`, zonder sleutel. Stuur bij voorkeur de coördinaten van een stad. | [Officiële handleiding](https://docs.tomorrow.io/reference/mcp-app). De leverancier bevestigt de extensie, `ui://widgets/viewer.html` en het juiste MIME-type. Weer, luchtkwaliteit en pollen. De actie die alleen de beschikbare schermen opsomt heeft zelf geen scherm. Het is een andere dienst dan de weer-API met eigen sleutel. |
| TomTom Maps | `https://mcp.tomtom.com/maps`, header `tomtom-api-key` met een sleutel van [my.tomtom.com](https://my.tomtom.com) waarvoor het product **MCP Server** aanstaat. [Installatie](https://docs.tomtom.com/tomtom-maps-mcp/documentation/quick-setup). | [Interactieve kaarten](https://docs.tomtom.com/tomtom-maps-mcp/documentation/interactive-maps) bij onder meer plaatszoeken, reistijden, routes en incidenten. Publieke preview. De aanbieder beschrijft de expliciete parameter `?apps=true` voor hosts waarbij detectie mislukt. De normale URL ondersteunt automatische detectie. Bekijk de [privacy-informatie](https://docs.tomtom.com/tomtom-maps-mcp/documentation/privacy) bij locatievragen. |
| Etherscan | `https://mcp-keyless.etherscan.io/mcp` zonder sleutel en met gedeelde limieten. Optioneel `https://mcp.etherscan.io/mcp` met een persoonlijke API-sleutel als Bearer. | [Tabel van de leverancier](https://docs.etherscan.io/build-with-ai/mcp#tools) noemt `render_etherscan_widget` bij beide versies. De [publieke vermelding](https://claude.com/marketplace/plugins/etherscan) betreft de sleutelloze dienst. De controle bevestigde een schermkoppeling op het adres zonder sleutel. |
| CoinGecko | [Connector voor koersen en grafieken](https://claude.com/marketplace/plugins/coingecko) op `https://mcp.coingecko.com/mcp` heeft geen aanmelding nodig. | Dit adres wijkt af van de [officiële API-koppeling](https://docs.coingecko.com/ai-integration/mcp-server) op `https://mcp.api.coingecko.com/mcp`. Alleen de eerste dienst leverde bij deze controle gekoppelde schermen. |
| Grafana | Zelf gehost, bijvoorbeeld `https://grafana-mcp.example.com/mcp` bij een passende publieke HTTPS-gateway. [Server](https://github.com/grafana/mcp-grafana) heeft `--transport streamable-http` en kan de inkomende verbinding met `--server-auth-token` beveiligen. Dit is een aparte sleutel voor de MCP-gateway. | [Grafana Apps](https://github.com/grafana/mcp-grafana/blob/main/docs/mcp-apps.md) gebruikt `render_grafana_app` voor metingen en traces wanneer zowel rendering als de bijbehorende opvraagcategorie zijn ingeschakeld. Beperk rechten op de gateway en het Grafana-account. `--disable-write` beperkt wijzigingen. Het serveraccount kan gedeeld zijn ondanks een persoonlijke toegangssleutel tot de gateway. |
| Sanity | `https://mcp.sanity.io`, Bearer-sleutel voor één project. [Handleiding](https://www.sanity.io/docs/ai/mcp-server), [sleutelbeheer](https://www.sanity.io/manage). | [Releasenotitie](https://www.sanity.io/docs/changelog/4045b638-9e6c-4f57-b58b-c13be37a8ff9) noemt een conceptenwidget en de [connector](https://claude.com/marketplace/plugins/sanity-connector) heeft interactieve ondersteuning. Bevestig de generieke MCP Apps-koppeling voordat je een actie als interactief labelt. |
| Mermaid Chart | [Gewone MCP-server](https://mermaid.ai/docs/ai/mcp-server) op `https://mcp.mermaid.ai/mcp` ondersteunt een handmatig token als volledige `Authorization`-waarde. | De speciale [Claude-app v2](https://mermaid.ai/docs/ai/mcp-apps-server/v2) en [v3](https://mermaid.ai/docs/ai/mcp-apps-server/v3) gebruiken andere adressen. v3 vereist ook voor `display_mermaid` aanmelding. De bibliotheek gebruikt de gecontroleerde v2-dienst. |

### Opmerkingen bij diagrammen en andere varianten

- **draw.io**. [Officiële MCP App Server](https://github.com/jgraph/drawio-mcp/tree/main/mcp-app-server) op `https://mcp.draw.io/mcp`. Geen aanmelding. `create_diagram` en `create_semantic_diagram` horen bij deze versie. Het losse pakket dat een browservenster opent werkt anders.
- **Excalidraw**. [Aanbieder](https://github.com/excalidraw/excalidraw-mcp), [broncode](https://github.com/excalidraw/excalidraw-mcp/blob/main/src/server.ts) koppelt `create_view` aan `ui://excalidraw/mcp-app.html`. De [Claude-vermelding](https://claude.com/marketplace/plugins/excalidraw-app-demo) gebruikt `https://mcp.excalidraw.com/mcp`. De README noemt de hoofd-URL zonder pad. Gebruik alleen het zonder redirect gecontroleerde adres. [Momentopnamen](https://github.com/excalidraw/excalidraw-mcp/blob/main/src/checkpoint-store.ts) kunnen op de server worden bewaard. Een optionele Redis-opslag heeft 30 dagen bewaartijd in de broncode. Dit is geen bewaargarantie voor de publieke dienst.
- **Svelte**. [Implementatie](https://github.com/sveltejs/ai-tools/blob/main/packages/mcp-server/src/mcp/handlers/tools/playground-link.ts) en [test](https://github.com/sveltejs/ai-tools/blob/main/packages/mcp-server/src/mcp/handlers/tools/playground-link.test.ts). `playground-link` verwijst naar `ui://svelte/playground-link` met het juiste MIME-type. [Officieel adres](https://svelte.dev/docs/ai/remote-setup).
- **Shop van Shopify**. `https://mcp.shop.com/`, zonder extra pad. [Officiële instructies](https://shopify.dev/docs/agents/shop-mcp) vereisen het nieuwe protocol van 28 juli 2026. Zoeken kan zonder account. De [Claude-connector](https://claude.com/marketplace/plugins/shop) hoort bij dit adres. De controle vond 26 zichtbare acties zonder schermkoppeling. Beschouw aanmelden, afrekenen en kopen als afzonderlijke handelingen die extra rechten eisen.
- **tldraw**. [Project en instructies](https://github.com/tldraw/tldraw/tree/main/apps/mcp-app) en [officieel manifest](https://github.com/tldraw/tldraw/blob/main/apps/mcp-app/server.json) vermelden `https://tldraw-mcp-app.tldraw.workers.dev/mcp`. Interactief canvas. Het ontwerp gebruikt onder meer `exec` in de widget, app-only opslag en maximaal 50 momentopnamen per sessie. De huidige bron beschrijft verwijdering na zeven dagen zonder nieuwe momentopname. De opgehaalde schermbron was groter dan de standaardlimiet van 2 MB. Deze dienst is buiten de bibliotheek gehouden.
- **Mixpanel**. Regionale servers in de [handleiding](https://docs.mixpanel.com/docs/mcp). De Europese versie is `https://mcp-eu.mixpanel.com/mcp`. De aanmeldmethode voor een serviceaccount gebruikt de specifieke vorm `Authorization: Bearer Basic <base64>`. `Display-Query` toont een interactieve grafiek bij een bestaande vraag. Voor een gebruiksvriendelijke integratie verdient regulier aanmelden de voorkeur boven het handmatig samenvoegen van een gebruikersnaam en wachtwoord. Bevestig de exacte URI via de actuele verbinding.

### Overige mogelijkheden voor de serverbeheerder

- [Todoist](https://github.com/todoist/todoist-mcp/blob/main/docs/mcp-apps.md) beschrijft een interactieve takenlijst bij `find-tasks-by-date`. Een aangevinkte taak kan via de host `complete-tasks` aanroepen. Het huidige lokale pakket is [@todoist/mcp](https://registry.npmjs.org/@todoist%2fmcp/latest). Verschil tussen lokale en beheerde versies blijft mogelijk.
- [Cloudinary](https://github.com/cloudinary/mcp#mcp-apps) noemt een galerij, details, uploaden en configuratie. De [gepubliceerde versie](https://registry.npmjs.org/@cloudinary%2fmcp/latest) was 0.1.4. De [code van deze versie](https://github.com/cloudinary/mcp/blob/v0.1.4/src/mcp-server/apps/uri.ts) levert het standaard MIME-type en URI-schema. Een serverbeheerder kan kiezen voor `npx -y @cloudinary/mcp@0.1.4 start` met de drie afzonderlijke omgevingsvariabelen `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` en `CLOUDINARY_API_SECRET`. Voeg voor alleen de galerij en details `--mcp-apps asset-gallery,asset-details` toe. Dit beperkt de aangeboden schermen. Beperk de onderliggende acties en rechten apart.
- [GitLab via het communityproject van zereight](https://github.com/zereight/gitlab-mcp) heeft een proef met een pipelineweergave bij `get_pipeline`. Daarvoor moet `--enable-mcp-apps=true` aanstaan. Standaard staat dit uit. De hosting van GitLab zelf valt buiten deze claim.
- De [Elastic Security MCP App](https://www.elastic.co/docs/solutions/security/mcp-app/elastic-security-mcp-app) is een [afzonderlijke referentie-implementatie](https://github.com/elastic/example-mcp-app-security) en preview, lokaal te installeren. Dit rechtvaardigt geen algemeen interactieve aanduiding voor Elastic.
- De [officiële MCP-voorbeelden](https://github.com/modelcontextprotocol/ext-apps/tree/main/examples) zijn geschikt om een host te testen met bijvoorbeeld [bladmuziek](https://github.com/modelcontextprotocol/ext-apps/tree/main/examples/sheet-music-server), [3D](https://github.com/modelcontextprotocol/ext-apps/tree/main/examples/threejs-server), [PDF](https://github.com/modelcontextprotocol/ext-apps/tree/main/examples/pdf-server) en [budgetten](https://github.com/modelcontextprotocol/ext-apps/tree/main/examples/budget-allocator-server). De [bladmuziekdemo](https://claude.com/marketplace/plugins/play-sheet-music) en [3D-demo](https://claude.com/marketplace/plugins/threejs-3d-viewer) gebruiken paden op `https://example-server.modelcontextprotocol.io/`. Label ze als demonstraties wanneer ze beschikbaar zijn.

## Persoonlijk aanmelden

Bij **Aanmelden met een account** opent de aanbieder in een nieuw tabblad. Controleer de gekozen organisatie, de regio en de rechten. Ga terug naar Bee Flow en controleer de verbinding. Ieder groepslid koppelt zijn eigen account via **Instellingen → Koppelingen**. Een beheerder van de aanbieder moet de toegang soms eerst goedkeuren.

De negen aanmeldkeuzes zijn **Amplitude (EU), Amplitude (US), Canva, ClickUp, DeepL, Klaviyo, Lucid, monday.com en Notion**. Voor alle negen heeft de Bee Flow-client de openbare gegevens van de dienst en de aanmeldserver uitgelezen. Alle 18 documentaanvragen slaagden. Bij elke aanmeldlink klopten de doelservice en de beveiligingsmethode. Er is geen klantaccount gebruikt, geen toestemming verleend en geen toegangsbewijs aangevraagd.

Een serverbeheerder moet een publiek bereikbaar, beveiligd Bee Flow-adres instellen. Voor monday.com moet dit via de standaardpoort voor HTTPS. Bij het verbreken van de verbinding verwijdert Bee Flow de eigen opgeslagen toegang. Trek zo nodig ook de toestemming bij de aanbieder in.

## Ondersteuning in andere chatprogramma’s

[Anthropic](https://claude.com/resources/articles/interactive-tools-in-claude) bevestigt uitdrukkelijk interactieve MCP Apps binnen Claude voor Amplitude, Asana, Box, Canva, Clay, Figma, Hex, monday.com en Slack. Het artikel noemt Salesforce als aangekondigd. Dit bewijst de mogelijkheid in die combinatie van host en leverancier. Een andere host, een ander adres of een lokaal pakket kan andere functies hebben.

### Bronnen over aanmelden en verschillen per aanbieder

De gegevens over aanmelden komen uit de openbare instellingen van de aanbieders. Ze bewijzen op zichzelf geen ondersteuning voor MCP Apps. De eerste acht aanbieders staan met persoonlijke aanmelding in de organisatiebibliotheek. De laatste vier zijn apart onderzocht. CIMD betekent dat de aanbieder de openbare clientgegevens van Bee Flow kan ophalen. S256 duidt op beveiliging van de aanmeldcode met PKCE.

| Dienst | Gegevens van de aanbieder | Relevante bijzonderheden |
| --- | --- | --- |
| Amplitude | [Documentatie](https://amplitude.com/docs/amplitude-ai/amplitude-mcp), [resource](https://mcp.amplitude.com/.well-known/oauth-protected-resource/mcp), [authenticatie](https://mcp.amplitude.com/.well-known/oauth-authorization-server) | `https://mcp.amplitude.com/mcp` voor de VS. Ook de [EU-dienst](https://mcp.eu.amplitude.com/.well-known/oauth-protected-resource/mcp) en de [EU-aanmeldserver](https://mcp.eu.amplitude.com/.well-known/oauth-authorization-server) zijn gecontroleerd. CIMD, publieke client en S256. Begin met `all:read`. Het afzonderlijke publieke [documentatieadres](https://amplitude.com/docs/amplitude-ai/docs-mcp-server) is `https://amplitude.com/docs/api/mcp`. |
| Canva | [Connector](https://claude.com/marketplace/plugins/canva-connector), [resource](https://mcp.canva.com/.well-known/oauth-protected-resource/mcp), [authenticatie](https://mcp.canva.com/.well-known/oauth-authorization-server) | `https://mcp.canva.com/mcp`. CIMD, publieke client en S256. Resource noemt onder meer leesrechten voor profiel, ontwerpgegevens en inhoud. |
| ClickUp | [Handleiding](https://help.clickup.com/hc/en-us/articles/33335772678423-What-is-ClickUp-MCP), [dienst](https://mcp.clickup.com/.well-known/oauth-protected-resource/mcp), [aanmelding](https://mcp.clickup.com/.well-known/oauth-authorization-server) | Bee Flow vraagt leesrechten voor de gekozen werkruimte. Meld je opnieuw aan als de toegang verloopt. |
| DeepL | [Documentatie](https://developers.deepl.com/docs/mcp), [resource](https://mcp.deepl.com/.well-known/oauth-protected-resource), [authenticatie](https://mcp.deepl.com/.well-known/oauth-authorization-server) | `https://mcp.deepl.com/v1/mcp` gebruikt OAuth en biedt expliciet CIMD aan. De [documentatiedienst](https://developers.deepl.com/docs/getting-started/docs-mcp-server) op `https://developers.deepl.com/mcp` is een afzonderlijk product. |
| Klaviyo | [Installatie](https://developers.klaviyo.com/en/docs/connect_to_the_klaviyo_mcp_server), [resource](https://mcp.klaviyo.com/.well-known/oauth-protected-resource/mcp), [authenticatie](https://mcp.klaviyo.com/.well-known/oauth-authorization-server) | De reguliere dienst op `https://mcp.klaviyo.com/mcp` gebruikt OAuth met CIMD, publieke client en S256. De Claude-versie vraagt expliciet `?include-mcp-app=true`. Een statische claim voor de reguliere versie vergt nadere bevestiging. |
| Lucid | [Handleiding](https://help.lucid.co/hc/en-us/articles/42578801807508-Integrate-Lucid-with-AI-tools-using-the-Lucid-MCP-server), [beheer](https://help.lucid.co/hc/en-us/articles/53780064823188-For-admins-Lucid-MCP-server-security-and-authorization), [dienst](https://mcp.lucid.app/.well-known/oauth-protected-resource/mcp), [authenticatie](https://mcp.lucid.app/.well-known/oauth-authorization-server) | `https://mcp.lucid.app/mcp`. CIMD, publieke client en S256. |
| monday.com | [Aanmeldvoorwaarden](https://developer.monday.com/api-reference/docs/mcp-dynamic-client-registration), [dienst](https://mcp.monday.com/.well-known/oauth-protected-resource/mcp), [authenticatie](https://auth.monday.com/.well-known/oauth-authorization-server/mcp) | `https://mcp.monday.com/mcp`. Afzonderlijke issuer op `https://auth.monday.com/mcp` met CIMD, publieke client en S256. De beheerder bij monday.com moet de nieuwe koppeling en de terugkeeradressen eerst goedkeuren. De lokale uitvoering werkt anders. |
| Notion | [Handleiding](https://developers.notion.com/guides/mcp/get-started-with-mcp), [dienst](https://mcp.notion.com/.well-known/oauth-protected-resource/mcp), [aanmelding](https://mcp.notion.com/.well-known/oauth-authorization-server) | Kies de juiste werkruimte en controleer zorgvuldig welke inhoud het gekoppelde account kan wijzigen. |
| Unsplash | [Resource](https://mcp.unsplash.com/.well-known/oauth-protected-resource/mcp), [authenticatie](https://mcp.unsplash.com/.well-known/oauth-authorization-server) | `https://mcp.unsplash.com/mcp`. CIMD, publieke client en S256. De aanmelding loopt via `unsplash.com`. De ondersteuning voor algemeen gebruik via Bee Flow is nog niet bevestigd. |
| Xero | [Resource](https://mcp.xero.com/.well-known/oauth-protected-resource/mcp), [authenticatie](https://mcp.xero.com/.well-known/oauth-authorization-server) | De [ontwikkelaarshandleiding](https://developer.xero.com/faq/remote-mcp) verwijst naar `https://api.xero.com/mcp/v1`. De Claude-koppeling gebruikt `https://mcp.xero.com/mcp`. De controles op het ene adres bewijzen geen toegang op het andere. |
| Gamma | [Registratievereisten](https://developers.gamma.app/mcp/gamma-mcp-server), [widgetbeschrijving](https://developers.gamma.app/mcp/mcp-tools-reference) | `https://mcp.gamma.app/mcp` ondersteunt voortgang en interactieve voorbeeldweergave. Bij eigen clients is vooraf goedkeuring van de callback vereist. |
| Miro | [Tools](https://developers.miro.com/docs/miro-mcp-tools), [authenticatie](https://mcp.miro.com/.well-known/oauth-authorization-server) | `board_show` illustreert een interactieve weergave. De gepubliceerde OAuth-metadata bij controle vermeldt alleen methoden met een clientgeheim. |

## Waar ondersteuning nog onzeker is

- [Airtable](https://airtable.com/developers/agents/mcp/other), [Linear](https://linear.app/docs/mcp), [Postman](https://github.com/postmanlabs/postman-mcp-server), [Atlassian](https://support.atlassian.com/atlassian-ai-gateway/docs/supported-tools/) en [Notion](https://developers.notion.com/guides/mcp/build-mcp-client) documenteren MCP. Een interactief aanmeldproces, een inhoudsvoorbeeld of een vermelding in een appwinkel volstaat op zichzelf niet.
- [Stripe](https://docs.stripe.com/mcp) noemt een interactief overzicht bij `get_balance_summary` in de publieke Treasury-preview. Dat sluit niet uit dat dit MCP Apps gebruikt. Het bevestigt het protocol en beschikbaarheid voor elk account ook niet.
- [Hugging Face](https://github.com/huggingface/hub-docs/blob/main/docs/hub/agents-mcp.md) noemt ook Gradio-apps die MCP-acties aanbieden. Dat is een andere betekenis van ‘app’.
- Voor de gewone diensten voor Astro, AWS Knowledge, Cloudflare Docs, Context7, DeepWiki, Exa, Google Developer Knowledge, Google Maps, Mapbox Docs, Microsoft Learn, Neon, Nuxt, OpenAI Docs, OpenObserve, Parallel Search, Perplexity, Render, Resend en Tavily is in het onderzochte materiaal geen doorslaggevend openbaar bewijs voor MCP Apps gevonden. Laat een actuele controle hier voorrang krijgen.
- [The Economist – Graphs](https://mcp-app.economist.com/docs/connector/terms/) vermeldt uitdrukkelijk een beperking tot persoonlijk, niet-commercieel gebruik via de daar genoemde ondersteunde assistenten. Neem het zonder aanvullende toestemming niet als Bee Flow-organisatiedienst op.

## Verantwoording van de controle

- De client gebruikt de [MCP-transportstandaard van 28 juli 2026](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports), met onderhandeling voor oudere versies. De [MCP Apps-specificatie](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) en de [officiële introductie](https://modelcontextprotocol.io/extensions/apps/overview) bepalen wat als scherm telt.
- Bee Flow meldt de extensie `io.modelcontextprotocol/ui` aan. De controle leest de pagina’s van `tools/list`, kijkt naar `_meta.ui.resourceUri` of de oudere sleutel `_meta["ui/resourceUri"]` en telt alleen zichtbare acties met een `ui://`-verwijzing. Acties die uitsluitend voor een app zijn bedoeld, blijven buiten de lijst voor de AI.
- Waar beschikbaar is `resources/list` vergeleken met de acties. Een bron hoeft niet in die lijst te staan. Bij de zeven gekoppelde diensten is met `resources/read` gecontroleerd of een scherm beschikbaar was met het type `text/html;profile=mcp-app`. Tijdens de gewone installatie haalt Bee Flow geen schermcode op.
- Alle 25 adressen uit de meettabel zijn opnieuw gecontroleerd met de Bee Flow-client in een afzonderlijk testproces via de internetproxy van de onderzoeksomgeving. Twee opeenvolgende metingen van de acties kwamen overeen. Er zijn geen klantgegevens, tokens of toolresultaten gebruikt.
- De beoordeling volgt de [MCP-beveiligingsaanbevelingen](https://modelcontextprotocol.io/specification/2026-07-28/basic/security_best_practices) en [richtlijnen voor autorisatie](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization). Voor diensten met een sleutel en zelfgehoste diensten zijn waar beschikbaar de aanwijzingen van de aanbieder gecontroleerd.

### Gemeten openbare adressen

De kolom *Alleen lezen* telt acties die de aanbieder uitdrukkelijk als alleen-lezen aanmerkt en die geen waarschuwing voor verwijderen hebben. Dit blijft een aanwijzing van de aanbieder. Bee Flow kiest bij het instellen alleen die acties vooraf.

| Dienst en handleiding | Gecontroleerd adres | Acties | Alleen lezen | Met scherm |
| --- | --- | ---: | ---: | ---: |
| [Amplitude Docs](https://amplitude.com/docs/amplitude-ai/docs-mcp-server) | `https://amplitude.com/docs/api/mcp` | 5 | 0 | 0 |
| [Astro Docs](https://docs.astro.build/en/guides/build-with-ai/) | `https://mcp.docs.astro.build/mcp` | 1 | 0 | 0 |
| [AWS Knowledge](https://awslabs.github.io/mcp/servers/aws-knowledge-mcp-server) | `https://knowledge-mcp.global.api.aws` | 5 | 5 | 0 |
| [Cloudflare Docs](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/) | `https://docs.mcp.cloudflare.com/mcp` | 2 | 2 | 0 |
| [CoinGecko](https://docs.coingecko.com/ai-integration/mcp-server) | `https://mcp.api.coingecko.com/mcp` | 2 | 2 | 0 |
| [CoinGecko Markets](https://claude.com/marketplace/plugins/coingecko) | `https://mcp.coingecko.com/mcp` | 13 | 12 | 2 |
| [Context7](https://github.com/upstash/context7) | `https://mcp.context7.com/mcp` | 2 | 2 | 0 |
| [DeepL Docs](https://developers.deepl.com/docs/getting-started/docs-mcp-server) | `https://developers.deepl.com/mcp` | 3 | 2 | 0 |
| [DeepWiki](https://docs.devin.ai/work-with-devin/deepwiki-mcp) | `https://mcp.deepwiki.com/mcp` | 3 | 0 | 0 |
| [draw.io](https://github.com/jgraph/drawio-mcp/tree/main/mcp-app-server) | `https://mcp.draw.io/mcp` | 4 | 4 | 2 |
| [Etherscan](https://docs.etherscan.io/build-with-ai/mcp) | `https://mcp-keyless.etherscan.io/mcp` | 17 | 17 | 1 |
| [Exa](https://github.com/exa-labs/exa-mcp-server) | `https://mcp.exa.ai/mcp` | 2 | 2 | 0 |
| [Excalidraw](https://github.com/excalidraw/excalidraw-mcp) | `https://mcp.excalidraw.com/mcp` | 2 | 2 | 1 |
| [Firecrawl](https://docs.firecrawl.dev/mcp-server/keyless) | `https://mcp.firecrawl.dev/v2/mcp` | 3 | 3 | 0 |
| [Google Developer Knowledge](https://developers.google.com/knowledge/mcp) | `https://developerknowledge.googleapis.com/mcp` | 3 | 3 | 0 |
| [Mapbox Docs](https://github.com/mapbox/mcp-server/tree/main/servers/docs) | `https://mcp-docs.mapbox.com/mcp` | 3 | 3 | 0 |
| [Mermaid](https://mermaid.ai/docs/ai/mcp-apps-server/v2) | `https://chatgpt.mermaid.ai/anthropic/v2/mcp` | 4 | 3 | 2 |
| [Microsoft Learn](https://learn.microsoft.com/training/support/mcp) | `https://learn.microsoft.com/api/mcp` | 3 | 3 | 0 |
| [Nuxt Docs](https://nuxt.com/docs/4.x/guide/ai/mcp) | `https://nuxt.com/mcp` | 17 | 16 | 0 |
| [OpenAI Docs](https://developers.openai.com/learn/docs-mcp) | `https://developers.openai.com/mcp` | 5 | 5 | 0 |
| [Parallel Search](https://docs.parallel.ai/integrations/mcp/search-mcp) | `https://search.parallel.ai/mcp` | 2 | 2 | 0 |
| [Shop by Shopify](https://shopify.dev/docs/agents/shop-mcp) | `https://mcp.shop.com/` | 26 | 12 | 0 |
| [Svelte Docs](https://svelte.dev/docs/ai/remote-setup) | `https://mcp.svelte.dev/mcp` | 4 | 4 | 1 |
| [Tavily](https://docs.tavily.com/documentation/keyless) | `https://mcp.tavily.com/mcp/` | 5 | 5 | 0 |
| [Tomorrow.io Weather](https://docs.tomorrow.io/reference/mcp-app) | `https://api.tomorrow.io/v4/weather-intelligence/mcp` | 9 | 9 | 8 |
| **Totaal** | **25 diensten** | **145** | **118** | **17** |

## Controles op gepubliceerde versies

Ook de volgende releasebestanden zijn op het bedoelde gedrag nagekeken. Een online dienst kan een andere versie inzetten.

- [GitHub v2.4.1](https://github.com/github/github-mcp-server/blob/v2.4.1/docs/server-configuration.md#mcp-apps) vermeldt MCP Apps, herkenning van de clientmogelijkheden en de vier ondersteunde acties.
- [Apify v0.25.1](https://github.com/apify/apify-mcp-server/blob/v0.25.1/README.md#ui-mode-configuration) bevat de automatische modus.
- [Mapbox v0.20.0](https://github.com/mapbox/mcp-server/blob/v0.20.0/servers/mcp-server/docs/render-map-tool.md) bevestigt het kaartscherm.
- [Sentry cli@4.9.0](https://github.com/getsentry/toolkit/blob/cli@4.9.0/packages/mcp-core/src/ui-resources.ts) levert de URI- en MIME-gegevens voor de grafieken.
- [n8n 2.50.17](https://github.com/n8n-io/n8n/blob/n8n@2.50.17/packages/@n8n/mcp-apps/README.md) bevat documentatie van de workflowpreview.
- [GitLab-communitypakket 3.4.2](https://github.com/zereight/gitlab-mcp/blob/da436b0fe3be54ed7183152be9a095833cfb8a6f/README.md) vereist de expliciete vlag voor de pilot.
- De geverifieerde releases [Todoist v26.1.0](https://github.com/todoist/todoist-mcp/blob/v26.1.0/docs/mcp-apps.md) en [Cloudinary v0.1.4](https://github.com/cloudinary/mcp/blob/v0.1.4/src/mcp-server/apps/uri.ts) ondersteunen eveneens MCP Apps.
