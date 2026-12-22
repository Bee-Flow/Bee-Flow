# Van idee tot geteste app in Bee Flow

**Plan en toetsing voor de AI-werkruimte van App Studio · 21 december 2026**

Een medewerker beschrijft wat het team nodig heeft, ziet direct waar de assistent aan werkt en kan het resultaat controleren voordat iemand de app gaat gebruiken. Bij een vervolgopdracht begrijpt de assistent welk scherm, onderdeel of probleem de medewerker bedoelt. Een suggestie kan altijd eerst worden aangepast. Publiceren, gevoelige gegevens delen en handelingen die toestemming vragen blijven bewuste keuzes.

De [eerste fase](APP-STUDIO-PLAN.nl.md) regelt tests, MCP, compatibiliteit en de afgeschermde React- en TypeScript-onderdelen. De tweede fase behandelt de manier waarop mensen en AI samen een app maken. Dezelfde bestaande app, rechten, testresultaten en herstelpunten blijven gelden.

## 1. Wat de gebruiker merkt

| Moment | Gewenst gedrag | Hoe we het controleren |
| --- | --- | --- |
| Eerste bezoek | Eén uitnodiging om te vertellen wat de app moet doen, met herkenbare voorbeelden en een bewerkbaar verzoek. | Begin zonder technische instellingen, vul een voorbeeld aan en verstuur het met het toetsenbord. |
| Verder werken | De huidige app en het geselecteerde onderdeel zijn herkenbaar. De gebruiker kan aangeven waarop een wijziging moet slaan. | Wissel van scherm en selectie. Controleer het volgende verzoek en heropen de app. |
| Een vraag stellen | Advies kan zonder wijziging. Voor een afgesproken plan beslist de gebruiker voordat de uitvoering begint. | Probeer tijdens advies toch te schrijven. Weiger een plan, verander het en keur de juiste versie goed. |
| Een taak uitvoeren | Eén compacte voortgangsweergave toont werk, controles en eventuele blokkades. De gebruiker kan stoppen. | Start een opdracht, stop tijdens een modelaanroep en controleer de definitie en het herstelpunt. |
| Samenwerken | Een team is zichtbaar als afzonderlijke keuze. Eén coördinator verdeelt het werk, bewaakt afhankelijkheden en brengt het resultaat terug. | Controleer de taakverdeling, twee onafhankelijke schermen, een conflict en een mislukte controle. |
| Na een wijziging | Laat zien wat echt is opgeslagen, wat nog moet worden goedgekeurd en wat de controles hebben aangetoond. | Open het scherm, bekijk de tests en maak de laatste wijziging ongedaan. Controleer ook een herladen sessie. |
| Telefoon of toetsenbord | De invoer blijft bereikbaar, belangrijke voortgang is hoorbaar en de focus blijft bij de taak. | Test smal en breed, zonder muis en met minder beweging. Controleer lange Nederlandse labels en foutmeldingen. |

## 2. Ontwerp van de werkruimte

De editor houdt de app centraal. Directe handelingen zoals voorbeeld, tests en herstel kosten geen extra AI-aanroep. Meer gespecialiseerde gereedschappen blijven bereikbaar. De assistent gebruikt de taal van de gebruiker en legt uit wat er met de app gebeurt. Voor het bespreken van een idee, het beoordelen van een plan en het toepassen van een wijziging blijven de bestaande toestemmingsgrenzen gelden. Elke keuze ondersteunt dezelfde app-technologie.

Het gesprek toont één doorlopend verhaal. Bij teamwerk zien gebruikers de bijdrage en status per taak. Technische informatie blijft op aanvraag beschikbaar. Bij fouten hoort een concrete vervolgstap en blijven invoer, goedkeuringen en eerder opgeslagen werk bruikbaar. De interface toont geen interne modelredeneringen of gevoelige invoer als voortgang.

## 3. Verdeling van het werk

Een enkele assistent is het vertrekpunt. Een team vraagt een bewuste keuze omdat elke specialist eigen modelaanroepen doet. De keuze blijft per app bewaard. Een aanvraag met een afbeelding gebruikt één assistent en meldt dit vooraf. De organisatie of installatie kan dit uitschakelen. De server controleert rechten en eigenaarschap bij elke actie. Een clientkeuze kan die grenzen nooit verruimen.

De coördinator kent de opdracht, de afspraken en de voortgang van het hele project. Specialisten krijgen hun doel, relevante afhankelijkheden, beschikbare gereedschappen en het bewijs dat nodig is om hun resultaat te beoordelen. Alleen onafhankelijke onderdelen mogen tegelijk wijzigen. Gemeenschappelijke gegevens, code en tests kennen eigen schrijfrechten. Bestaande limieten voor kosten, aantal agents, parallel werk en herstelrondes blijven gelden. Een gecachte invoer blijft meetellen voor de omvang van de taak.

## 4. Context en hergebruik

1. **Meet eerst.** Vergelijk lege en gevulde apps, de eerste vraag en een vervolg, kleine en grote modellen en alle teamrollen. Meet naast invoerlengte ook wat het model nog kan doen.
2. **Houd de vaste instructies stabiel.** Zet rollen, bevoegdheden en vaste gereedschappen vooraan. Schermkeuze, recente resultaten en de opdracht horen bij het actuele verzoek. Geef voorbeeldgegevens en opgehaalde tekst geen extra bevoegdheden.
3. **Geef details waar ze nodig zijn.** Stuur een bruikbare selectie en maak verdere informatie opvraagbaar. Behoud onder meer doel, taal, goedkeuring, versie, selectie, relevante fout en nog te beantwoorden gereedschapsresultaten.
4. **Reserveer ruimte voor het antwoord.** Gebruik het modelvenster, de ingestelde limiet en het vereiste uitvoerbudget. Verklein oude context in samenhangende groepen. Houd aanroepen, resultaten en verplichte providersignaturen bij elkaar. Als het minimum niet past moet dat zichtbaar worden voordat de volgende modelaanroep wordt gedaan.
5. **Stem het verzoek af op de provider.** Behoud de contracten voor streaming en gewone antwoorden. Gebruik ondoorzichtige sleutels waar ondersteund. Hergebruik geen opgeslagen antwoorden of gegevens tussen gebruikers. Vraag geen extra betaalde opslag aan zonder passende instelling.
6. **Controleer het resultaat.** Meet gerapporteerde invoer, uitvoer en cachegebruik afzonderlijk. Een onbekende waarde krijgt geen verzonnen percentage. Maak een onderscheid tussen een kleinere aanvraag en een door een provider bevestigde cachetreffer.

### Wat de software bewaart en wat het model krijgt

De opgeslagen app en de gespreksgeschiedenis blijven intact. Voor elke aanroep bepaalt de server hoeveel er in het actuele modelvenster past. De limiet van de organisatie geldt ook voor specialisten. De berekening houdt 6% vrij voor de berichtvorm van de provider en reserveert tot een vijfde van het venster voor het antwoord. Als de invoer korter is kan het antwoord meer ruimte krijgen, tot de ingestelde uitvoerlimiet. Dit zijn schattingen. Tokenisatie en afbeeldingskosten verschillen per model.

Bij een lang ontwerp krijgen de geselecteerde onderdelen, hun sectie en hun scherm voorrang. Een schermspecialist ziet de eigen onderdelen en de namen van andere schermen voor navigatie. Een gedeeltelijk overzicht is expliciet als zodanig gemarkeerd. Bij een kleine invoerruimte blijven beknopte basisregels en de instructies voor de taak aanwezig. Oudere gespreksbeurten en daarna eerdere gereedschapsrondes kunnen als geheel vervallen. Het actuele verzoek en de laatste ronde met alle bijbehorende antwoorden blijven bij elkaar. Als ook dat niet past, krijgt de gebruiker een melding om de opdracht op te delen. De server stuurt die te grote aanvraag niet door.

Alle veldnamen, keuzelijsten en validatieregels van de aangeboden gereedschappen blijven gelijk. Alleen de toelichtingen hebben een kortere weergave voor het model. Met `app_inspect_catalog` kan het model de volledige uitleg van een toegestaan gereedschap opvragen. Bij zeer weinig ruimte krijgt het eerst een selectie en een lijst van beschikbare namen. Het opgevraagde gereedschap wordt aan de volgende aanvraag toegevoegd. De server controleert rechten en eigenaarschap tegen het oorspronkelijke menu, ook bij rechtstreeks opgevraagde informatie.

De assistent gebruikt voor ondersteunde eindpunten een afgeleide sleutel met een aparte waarde per organisatie, gebruiker, app, sessie, rol, provider en model. Die sleutel bevat geen leesbare klant- of sessiegegevens. De sleutel helpt bij de routering en is op zichzelf geen beveiligingsgrens. De server controleert elke handeling. Voor zelf beheerde OpenAI-compatibele eindpunten voegt Studio geen leverancierspecifieke cachevelden toe. Bij een expliciet afgewezen markering op een beheerd eindpunt mag er één nieuwe poging zonder die markering plaatsvinden, uitsluitend voordat er antwoorddata zijn ontvangen.

## 5. Metingen en praktijkproef

### Omvang van het verzoek

Onderstaande meting gebruikt een fictieve, lege bestelapp, dezelfde korte opdracht en de beginversie van deze fase (`b20ff706d`). De voor- en nameting tellen telkens de JSON van de berichten en de aangeboden gereedschappen, met `o200k_base` uit `@dqbd/tiktoken` 1.0.22. De aantallen gereedschappen bleven in deze vergelijking gelijk. De meting omvat de volledige opbouw van de eerste aanvraag per profiel. Specifieke opdrachten van de coördinator, de resultaten van een agent, eventuele bijlagen en antwoordtokens vallen erbuiten.

| Voorbeeld | Gereedschappen | Tokens vooraf | Tokens nu | Afname |
| --- | ---: | ---: | ---: | ---: |
| Eerste opdracht | 111 | 73.077 | 48.924 | 33% |
| Vervolgvraag | 111 | 73.098 | 48.945 | 33% |
| Eerste opdracht, kleiner model | 51 | 36.095 | 30.603 | 15% |
| Coördinator | 53 | 50.741 | 33.308 | 34% |
| Dataspecialist | 38 | 41.003 | 7.764 | 81% |
| Codespecialist | 31 | 37.778 | 7.788 | 79% |
| Schermspecialist | 44 | 44.848 | 28.544 | 36% |
| Testspecialist | 29 | 38.353 | 6.167 | 84% |

Het volledige profiel gebruikt hier `claude-sonnet-5-5`, het kleinere profiel `claude-haiku-4-5`. De invoer is “Build an order app with filters and an export to CSV.” De vervolgvraag “Add a chart for sales.” volgt op een korte uitwisseling over het toevoegen van een bestelscherm. De rollen gebruiken het bijbehorende menu. We maten ook de profielen voor GPT-5.6, Gemini 3.1 Pro en een lokaal model. Dit zijn lokale metingen van inhoud. Uiteindelijk bepalen de providers het aantal tokens op de factuur, hergebruik, prijs, vertraging en antwoordkwaliteit.

Studio kiest bij het aanmaken van de app twee willekeurige identificatiecodes. Met vaste waarden `scr_orders` en `sec_orders` telde een herhaalmeting 73.069 tegenover 48.914 tokens voor de eerste opdracht en 38.345 tegenover 6.157 voor de testspecialist. De afgeronde percentages bleven gelijk. Bij het opsplitsen van de functie die de aanvragen samenstelt, zijn alle 40 combinaties van profiel, opdracht en venstergrootte opnieuw vergeleken. De berichten en gereedschappen waren in elke combinatie byte voor byte gelijk aan die van vlak voor het opsplitsen.

Bij een gesimuleerd venster van 8.192 tokens passen alle geteste eerste opdrachten, vervolgvragen en rollen. Het lokale model krijgt bij de eerste opdracht 18 van de 51 toegestane gereedschappen direct en 33 op aanvraag. De gemeten JSON telt 3.757 tokens. De voorzichtige schatting van Studio is 4.637 bij een invoerlimiet van 6.062. Een complexe opdracht met een zeer grote bijlage of een omvangrijk gereedschapsresultaat kan nog steeds om opsplitsing vragen.

De [regressietests voor de profielen](../server/usecases/ai/appStudioBuilder/contextProfiles.test.js) maken de voorbeeldapp en de aanvragen opnieuw aan zonder betaalde modelaanroep. De [tests van het contextvenster](../server/usecases/ai/appStudioBuilder/contextWindow.test.js) en de [proef met de echte aanroeplus](../server/usecases/ai/appStudioBuilder/contextLoop.test.js) controleren onder meer de positie van het geselecteerde onderdeel, opvraagbare uitleg, behoud van geldige aanroepgroepen en het weigeren van een te grote aanvraag. De tests bewaken gedrag en verhoudingen zodat een legitieme nieuwe functie ruimte kan krijgen.

### Van opdracht tot controle

In een Nederlandstalige browserproef gebruikte de echte editor de serverroutes voor het gesprek, het team en het sessieherstel met een tijdelijke database. De appgegevens waren fictief. De modelantwoorden en de verbruikscijfers waren vooraf bepaald. Het plan liet de app ongewijzigd. Na goedkeuring werkten drie specialisten tegelijk aan hun eigen scherm. Vanuit het resultaat konden we het voorbeeld en de tests openen zonder nog een modelaanroep. De verbruiksdetails bleven gelijk na opnieuw laden. Het team meldt afzonderlijk wanneer opgeslagen tests niet zijn uitgevoerd. In een lege testlijst kan de gebruiker een bewerkbare opdracht voor twee testvoorstellen klaarzetten. Dit maakt geen test aan en verstuurt nog geen verzoek.

De proef omvatte een uitvoeringsronde met 21.320 invoertokens en 1.360 uitvoertokens. Negen van de elf aanroepen rapporteerden cachegegevens, samen voor 21.300 invoertokens. Daarvan werden er in het testantwoord 8.400 als hergebruikt gemeld. De interface toont dan 39% en de dekking van de meting. Ontbrekende cijfers tellen niet mee als nul. Een echte nul telt wel mee. Deze proef controleert de weergave en de optelling, zonder uitspraak over een werkelijke cachetreffer bij een externe dienst.

## 6. Vrijgave, beheer en herstel

- **Aan de slag.** Start in de bestaande editor met één assistent. Een voorbeeld vult de opdracht aan. De gebruiker mag deze bewerken of weghalen voor verzending. Bij een klein scherm is het gesprek over de hele breedte bereikbaar. Teruggaan herstelt de focus. Invoegen, slepen en andere handmatige bewerkingen blijven beschikbaar.
- **Veilig samenwerken.** Teamwerk is beschikbaar zonder extra configuratie. Het bestaande installatie- en organisatiebeleid behoudt voorrang. Gebruik de optie om eerst een plan te bekijken voor werk dat beoordeling nodig heeft. Het adviesgesprek schrijft niet naar de app. Publicatie blijft een eigen handeling.
- **Controle voor vrijgave.** Controleer Nederlandse en Engelse tekst, toetsenbord en focus, aanroepcontracten, bijbehorende rechten, verbruiksgegevens na herladen, typecontroles, productiebouw en bestaande appvoorbeelden. De breedtes 320, 390, 768 en 1.280 pixels zijn in Chromium gecontroleerd. De geautomatiseerde controles van focus en aankondigingen vervangen geen praktijktest met verschillende schermlezers.
- **Beheer.** Vergelijk voor dezelfde taak de kwaliteit van de uitkomst, tijd tot een werkende app, aantal aanroepen, contextomvang, gemeten hergebruik en werkelijke kosten. Houd daarbij rekening met modelversies, hergebruikstermijnen, beschikbare meetgegevens en tarieven voor wegschrijven. Gebruik voor leveranciersproeven een apart project met fictieve gegevens. Gebruikers hoeven hiervoor niets in te stellen.
- **Herstel.** Een beheerder kan teamwerk voor nieuwe aanvragen uitschakelen. De bestaande versies en herstelpunten blijven bruikbaar. De tweede fase vereist geen omzetting van opgeslagen apps. Bij terugdraaien van de software kan de eerste fase zelfstandig blijven draaien.

## 7. Bronnen en keuzes voor providers

Deze vergelijking gebruikt de openbare documentatie die op 21 december 2026 beschikbaar was. Een provider bepaalt of het begin van twee aanvragen voldoende overeenkomt, of de gegevens nog in de cache staan en welke prijs geldt. Een API die dezelfde berichtvorm accepteert als OpenAI ondersteunt daarmee nog geen speciale cache-instellingen.

| Platform | Betekenis voor de implementatie |
| --- | --- |
| [OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching) | Stabiele volgorde en een ondoorzichtige sleutel. Alleen op bekende OpenAI-eindpunten met een geschikt catalogusmodel vanaf GPT-5.6 krijgt de vaste instructie een extra markering. De bestaande bewaartermijn blijft gelden. Recente modellen kunnen ook voor wegschrijven kosten rekenen. |
| [Azure OpenAI](https://learn.microsoft.com/en-us/azure/ai-services/openai/how-to/prompt-caching) | Gebruik het achterliggende model van de implementatie. Omdat ondersteuning verschilt tussen Standard en PTU-M wordt de extra markering alleen voor bekende modellen vanaf GPT-6 op beheerde eindpunten gebruikt. |
| [Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) | Houd rekening met het modelspecifieke minimum en maximaal vier markeringen. Bij verschillende bewaartijden komt de langste eerst. Gewone invoer, gelezen en geschreven cachetokens zijn afzonderlijke tellers. |
| [Gemini](https://ai.google.dev/gemini-api/docs/caching) en [Vertex AI](https://cloud.google.com/vertex-ai/generative-ai/docs/context-cache/context-cache-overview) | Gebruik impliciete caching bij geschikte modellen. Een expliciete cache heeft een eigen levensduur en opslagkosten. Houd [signaturen van toolaanroepen](https://ai.google.dev/gemini-api/docs/thought-signatures) intact tijdens een vervolgstap. De adapter koppelt een gestreamde signatuur aan de bijbehorende aanroep, ook bij parallelle gereedschappen. De interface ontvangt die signatuur niet. |
| [Mistral](https://docs.mistral.ai/inference/conversations/advanced/prompt-caching) | Gebruik een stabiele, ondoorzichtige sleutel die geen persoonsgegevens bevat. Gelezen tokens maken deel uit van de totale gerapporteerde invoer. |
| [Scaleway](https://github.com/scaleway/docs-content/blob/main/pages/generative-apis/faq.mdx#how-does-token-caching-work) | Automatisch beheer en [isolatie per Scaleway-project](https://github.com/scaleway/docs-content/blob/main/pages/generative-apis/security/data-privacy.mdx). Een Scaleway-project kan verschillende Bee Flow-organisaties bedienen. |
| [IONOS](https://docs.ionos.com/cloud/ai/ai-model-hub/how-tos/text-generation) en [EU GPT](https://www.eugpt.ai/openapi.yaml) | Gebruik de gedocumenteerde berichtvorm en de meetgegevens die het eindpunt werkelijk terugstuurt. De schema's beloven geen teller voor cachetreffers. |
| [vLLM](https://docs.vllm.ai/en/latest/design/prefix_caching/) | Standaard een eigen afscherming voor de context van een Studio-gesprek en rol. Wie voor een oude server de scheiding met `LOCAL_VLLM_CACHE_SALT=0` uitzet, moet klanten op aparte servers houden. De modelserver bepaalt of hergebruik actief is. |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) | Ondersteunt hergebruik van de prompt en kan hierover voortgang rapporteren. Verwerk tussentijdse voortgang afzonderlijk van de definitieve verbruiksmeting. |
| [SGLang](https://docs.sglang.io/docs/advanced_features/session_radix_cache.md) en [LocalAI](https://github.com/mudler/LocalAI/blob/master/docs/content/models/disk-prompt-cache.md) | Controleer configuratie en gebruikersscheiding op de lokale modelserver. Afzonderlijke organisaties die dezelfde modelinlog gebruiken kunnen daar als dezelfde identiteit gelden. |
| [Ollama](https://docs.ollama.com/api/chat), [LM Studio](https://lmstudio.ai/docs/developer/openai-compat), [TGI](https://huggingface.co/docs/text-generation-inference/reference/api_reference), [Jan](https://jan.ai/docs/desktop/api-preference), [KoboldCpp](https://github.com/LostRuins/koboldcpp/wiki/Concedo-API) en eigen compatibele servers | Deel het vaste begin van de opdracht waar dat kan. Laat de server over het daadwerkelijke hergebruik beslissen. Een geladen model of een snellere reactie bewijst geen cachetreffer. |

## 8. Bronnen voor de gebruikerservaring en veiligheid

- De documentatie van Bolt over [projectcontext](https://support.bolt.new/prompting/manage-context), [gerichte wijzigingen](https://support.bolt.new/building/visual-edits) en [tokenefficiëntie](https://support.bolt.new/prompting/maximizing-token-efficiency) onderbouwt korte opdrachten, zichtbare selectie en directe bediening voor terugkerende handelingen.
- [Anthropic over context](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) en [gereedschappen](https://www.anthropic.com/research/writing-tools-for-agents) beschrijft hoe je de informatie voor een beslissing kiest en aanvullende details op aanvraag levert.
- De [OpenAI-handleiding voor multi-agentsystemen](https://openai.github.io/openai-agents-js/guides/multi-agent/) en het [praktijkonderzoek van Anthropic](https://www.anthropic.com/research/multi-agent-research-system) beschrijven coördinatie, zelfstandige taken en de extra kosten van parallel werk.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [statusmeldingen](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) en [ARIA voor gespreksgeschiedenis](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA23) vormen de basis voor toetsenbord, focus, leesvolgorde en rustige voortgang.
- [OWASP over veilige agents](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html), [instructies in onbetrouwbare inhoud](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html) en de [MCP-specificatie voor gereedschappen](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) ondersteunen controle aan de serverkant en expliciete toestemming voor risicovolle acties.
