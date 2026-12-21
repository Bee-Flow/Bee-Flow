# Eén Bee Flow App Studio

**Uitvoeringsplan voor bestaande en nieuwe apps, testen en MCP**

21 december 2026 · De wijzigingen staan in de werkversie van Bee Flow. Een productie-uitrol en acceptatie met eigen klantapps zijn nog afzonderlijke stappen.

| Wie | Wat verandert in de werkversie | Hoe controleer je het? |
| --- | --- | --- |
| Appmaker | Eén editor voor bestaande en nieuwe apps. Je beschrijft het gewenste gedrag en kiest eventueel een stijl. | Open een bestaande app, voeg één interactief onderdeel toe en controleer ook de oude knoppen. |
| Tester | In **Tests** kun je zoeken, filteren, selectief herhalen en een eerdere uitslag openen. | Laat één test bewust mislukken. Verbeter de app, test opnieuw en open de eerdere fout. |
| MCP-gebruiker | Je kunt één test lezen, testen bij het opslaan en gericht verwijderen. Eerdere rondes zijn terug te vinden na opnieuw verbinden. | Volg het voorbeeld in fase B met een tijdelijke app en twee tests. Controleer dat de tweede test blijft bestaan. |
| Serverbeheerder | Optionele browserbibliotheken hebben een eigen plek in **Modules**. | Controleer een aangeboden versie en sta die pas toe na een geslaagde proef. Trek de toestemming op de testserver weer in. |

## 1. Wat de gebruiker moet kunnen

Een planner opent de bestaande orderapp en vraagt in het Nederlands om een weekplanning. Na het verplaatsen van een order wil zij de nieuwe datum zien. Alleen planners mogen een datum opslaan. Een collega mag de planning lezen en filteren.

1. De planner beschrijft de wijziging in de gewone editor en kiest eventueel een uitstraling. Studio vraagt niets over React, TypeScript, Vite, bestanden of een bouwmethode.
2. De assistent gebruikt de bestaande tabel, navigatie, rollen en acties. Voor een nieuw interactief onderdeel mag hij een herbruikbare React-component maken. Een nieuwe lijst of knop kan uit de gewone bibliotheek komen. Beide staan op hetzelfde scherm.
3. De planner bekijkt het concept op een breed en een smal scherm. Ze kan de tekst van één plaatsing aanpassen of bewust alle plaatsingen wijzigen. De bestaande lijst blijft bruikbaar.
4. Met fictieve orders controleert ze de nieuwe planning, het weigeren van een wijziging door een lezer, een lege week en het opslaan van een juiste datum. De testwijzigingen blijven in de testkopie.
5. Als een controle faalt, ziet ze de betrokken test, stap en reden. Ze kan gericht opnieuw testen. Voor publicatie volgt een volledige controle van de actuele versie. De gepubliceerde app verandert pas bij publicatie door een bevoegd persoon.

Dezelfde functies zijn bereikbaar voor een bevoegde MCP-client. Via MCP moet ook na het sluiten van de verbinding duidelijk zijn welke tests zijn uitgevoerd en welke zijn overgeslagen.

Het voorbeeld voor de gebruikservaring is de korte weg van een beschrijving naar een werkende webapp, zoals bij Bolt. Bee Flow moet dat combineren met bestaande bedrijfsgegevens, herbruikbare processen, controle per rol, uitlegbare tests en versieherstel. Een medewerker hoeft geen code te lezen om te zien wat een knop doet en wie die mag gebruiken.

## 2. Uitgangspunt in de code

| Onderdeel | Aangetroffen situatie | Besluit |
| --- | --- | --- |
| App maken | De startvraag heeft een keuze tussen automatisch, standaard en maatwerk. De server schakelt projectcomponenten standaard uit. | Eén startvraag, met ruimte voor doel, gebruikers, gegevens en ontwerp. Ondersteuning werkt bij een standaardinstallatie. |
| Bestaande apps | Schermen, gewone componenten, oudere React-blokken en herbruikbare componenten hebben al een gemeenschappelijke appdefinitie. | Dezelfde definitie en editor blijven leidend. Openen voert geen conversie uit. |
| Bouwproces | De server heeft al een versievaste React-runtime, TypeScript-controle en Vite-bundeling met een afgeschermd proces. | Gebruik de bestaande gereedschappen. De gebruiker hoeft geen ontwikkelomgeving of pakketbeheer in te richten. |
| Tests | De server kent negen testsoorten. De editor en toolbeschrijvingen maken ze slechts gedeeltelijk vindbaar. Een ontbrekende stap of testkopie kan een misleidende uitslag geven. | Gebruik dezelfde begrippen, selectie en uitkomsten in de editor, API en MCP. Rapporteer wat werkelijk is gecontroleerd. |
| Verwijderen | De oude MCP-opslagtool weigert verwijderen. De editor heeft al een afzonderlijk verwijderpad. | Een aparte destructieve MCP-tool verwijdert één test via hetzelfde beveiligde pad. |
| Historie | Een actielog beschrijft stappen van één actie. Het laatste testresultaat kan worden overschreven bij herhaling. | Geef elke testronde een eigen ID en bewaar begrensde, afgeschermde testdetails apart van het actielog. |
| Aanvullende modules | Er is al versiecontrole voor een beperkte set npm-pakketten. De bediening staat bij de automatiseringen van een organisatie, terwijl toestemmingen voor de hele server gelden. | Maak dit vindbaar voor serverbeheerders. Nieuwe pakketversies zijn standaard geblokkeerd totdat de beheerder die versie controleert en toestaat. |

## 3. Uitvoering en volgorde

### Fase A · Betrouwbare uitslagen

- Maak fouten reproduceerbaar met kleine voorbeeldapps. Dek acties, schermen, herbruikbare componenten, bezoekers, toegangsregels, triggers, laden, recepten en metingen af.
- Een onbekend veld, ontbrekende testregel, ongeldige rol of niet-uitgevoerde vereiste stap kan geen geslaagde controle opleveren. Een test die juist verwacht dat een scherm verborgen is, blijft geldig.
- Laat een fout in de invoer van één test de andere onafhankelijke tests ongemoeid. Stop de ronde als de testkopie na een wijziging niet aantoonbaar is hersteld.
- Laat een snelle ronde de gevolgen van wijzigingen, nieuwe en gewijzigde tests en eerdere problemen meenemen. Laat de gebruiker ook gericht selecteren, zoeken, filteren, opnieuw proberen en alles uitvoeren.
- Leg de versie van het concept, de testinvoer en de betrokken testrevisies vast. Bij een gelijktijdige wijziging krijgt de gebruiker een conflict en kan hij opnieuw lezen. Een verouderde uitslag mag een nieuwere revisie nooit groen maken.
- Toon het verschil tussen geslaagd, verwachting mislukt, testfout, technisch probleem en niet uitgevoerd. Nul uitgevoerde tests is geen bewijs dat een app werkt. Een selectie vervangt de volledige publicatiecontrole niet.
- Houd een eerdere uitslag en een eerdere versie van de test uit elkaar. Bij een uitslag zie je onder meer de appversie, de testversie, de duur en gesimuleerde stappen. Je kunt een oudere versie van de test bekijken en als nieuwe versie opslaan. De controles en het testdoel horen bij elkaar. Als het doel destijds leeg was, verdwijnt bij herstel ook een latere bevestiging.

**Klaar wanneer** dezelfde selectie via de editor en MCP dezelfde tests aanwijst en een bewust foutieve of overgeslagen controle zichtbaar blijft.

#### Voorbeeld van een acceptatieset

De negen testsoorten vullen elkaar aan. Gebruik fictieve gegevens met een vooraf bekende uitkomst. Kies per app de relevante controles. De voorbeeldbedragen hieronder horen bij twee vervallen facturen van € 4.280,20 en € 735,80.

| Testsoort | Proef | Verwachte uitkomst |
| --- | --- | --- |
| Actie · `action` | Een medewerker vraagt een betalingsherinnering aan. | De test registreert precies één gesimuleerde e-mail. Er gaat geen echte e-mail uit. |
| Automatische reactie · `trigger` | Een factuur krijgt voor het eerst de status betaald. | Het gekoppelde proces start één keer. Een wijziging in een los tekstveld start het niet opnieuw. |
| Scherm · `screen` | Open het overzicht en filter op vervallen facturen. | De bedoelde knop is bereikbaar en na de klik zijn de juiste facturen zichtbaar. |
| Bezoeker · `public` | Open zonder account een formulier dat openbaar mag zijn. | Alleen de daarvoor bestemde velden en acties zijn toegankelijk. |
| Toegang · `access` | Controleer welke rijen een medewerker van vestiging A mag lezen. | De medewerker ziet de gegevens van A. Een rij van vestiging B blijft afgeschermd. |
| Onderdeel · `component` | Kies op een telefoon in het nieuwe overzicht **Te laat**. | De twee juiste facturen verschijnen en de weergave past binnen het scherm. |
| Laden · `load` | Bied twee geldige rijen en één ongeldige rij aan. | Twee rijen worden in de testkopie verwerkt en één rij wordt afgekeurd. |
| Gegevensbewerking · `recipe` | Laat betaalde facturen weg uit de lijst met openstaande posten. | De verwachte posten blijven over, zonder dubbele rijen. |
| Berekening · `measure` | Bereken het totaal van de twee vervallen facturen. | Het totaal is € 5.016,00. Een afwijking van één cent laat de controle mislukken. |

Dit is een voorstel voor de acceptatie op een bedrijfsapp. In hoofdstuk 5 staat welke proeven al zijn uitgevoerd.

### Fase B · Zelfstandig testen via MCP

| Doel | Gereedschap | Verwachte uitkomst |
| --- | --- | --- |
| Tests vinden | `app_list_tests` | ID, soort, revisie, status en laatste uitvoering. Voor grote apps een compacte lijst met vervolgpagina. |
| Eén test lezen | `app_get_test` | De actuele definitie en versie, zonder auteurs of oude revisies. |
| Opslaan en controleren | `app_upsert_test` | Met `verify: true` volgt meteen een controle van de opgeslagen revisie. Opslaan en slagen hebben elk een eigen uitkomst. |
| Testen | `app_run_tests` | Ronde-ID, versie, selectie, aantallen, fouten en een gerichte herhaling. |
| Eerdere rondes vinden | `app_list_test_runs` | Nieuwste rondes eerst, optioneel voor één test. |
| Details opvragen | `app_get_test_run` | De gekozen ronde of de uitvoering van één test, met duur, vorige status, falende controles en beschikbare stapinformatie. |
| Actieverloop onderzoeken | `app_get_run` | Afzonderlijk actielog wanneer de test een actie met een eigen log-ID heeft gestart. |
| Bewust verwijderen | `app_delete_test` | Verwijdert exact één test in de aangegeven app en geeft een ontvangstbevestiging. |

**Voorbeeld van een veilige werkwijze.** Vervang de voorbeeld-ID’s en revisie door die uit de voorgaande antwoorden. De laatste regel is alleen bedoeld voor een expliciete verwijderopdracht.

```text
app_list_tests     {"appId":"APP","compact":true,"status":"issues"}
app_get_test       {"appId":"APP","testId":"TEST"}
app_run_tests      {"appId":"APP","only":["TEST"],"compact":true}
app_list_test_runs {"appId":"APP","testId":"TEST"}
app_get_test_run   {"appId":"APP","roundId":"RONDE","testId":"TEST"}
app_delete_test    {"appId":"APP","testId":"TEST","expectRevision":3}
```

Een opslagverzoek met `verify: true` beantwoordt twee vragen. `saved` beschrijft wat er met de testdefinitie is gebeurd. `verification.status` geeft de uitslag van de gegevens die zojuist zijn opgeslagen. Bij een mislukte controle blijft de test bewaard. Bij een conflict lees je de test opnieuw en beoordeel je de gewijzigde versie voordat je nogmaals een wijziging indient.

Gebruik `roundId` voor de complete testronde en `runId` voor een actielog. Een testronde heeft ook een eigen resultaat als geen actie een logboek heeft gemaakt. Als een test later is verwijderd, blijft de samenvatting van een gedeelde ronde intact zolang er nog resultaten zijn. De details bevatten alleen nog beschikbare tests. Een lege vervolgpagina is dan mogelijk. Gebruik `nextOffset` uit het antwoord als `offset` van de volgende aanvraag.

- Alleen de benodigde rechten gelden. Een leessleutel mag geen test starten, wijzigen of verwijderen. De server controleert zowel het token als de toegang tot de specifieke app en test. Toegang tot ruwe brongegevens en historische details blijft beperkt tot de eigenaar.
- Het test-ID is verplicht bij verwijderen. Gebruik de laatst gelezen revisie als extra bescherming. Een naam, lijst, onbekend argument of ID van een andere app mag geen verwijdering veroorzaken. Een gelijktijdige wijziging tijdens verwijderen wordt in de database gecontroleerd.
- De interne bouwhulp behoudt de beperking op het afzwakken en verwijderen van controles. De aparte MCP-verwijdertool heeft een expliciete markering voor destructieve acties. Opslaan met een verouderde revisie geeft een conflict.
- Bewaar per app maximaal de 50 meest recente niet-lege rondes binnen de bestaande bewaartermijn voor uitvoeringen. Verwijderen van de test ruimt ook de bijbehorende testdetails op. Een oorspronkelijk rondetotaal kan dan groter zijn dan het aantal nog beschikbare details.
- Neem alleen noodzakelijke velden op in de historie. Toon controlepaden, operators, status, duur, aantallen, veilige waarden en foutcodes. Bewaar geen vrije fouttekst, rijen, prompts, antwoorden van modellen, formulieren of schermafbeeldingen. Geef aan wanneer waarden zijn afgeschermd en wanneer resultaten zijn ingekort.

**Klaar wanneer** een afzonderlijke MCP-client de eerdere fout na een nieuwe geslaagde uitvoering kan terugvinden, een verouderde verwijderopdracht wordt geweigerd en precies de bedoelde test verdwijnt met een geldige schrijfsleutel.

### Fase C · Eén editor voor iedere app

1. Schakel de bestaande ondersteuning voor projecten standaard in. Een installatie zonder ingestelde variabelen moet een TSX-component kunnen bouwen, tonen en testen. Bestaande expliciete beperkingen van beheerders en organisaties blijven van kracht.
2. Haal technische methodekeuzes uit de startvraag voor een app én uit het maken van een scherm op basis van een tabel. Geef de assistent één opdracht over het gewenste gedrag. Bewaar de keuzes voor ontwerp, gegevens, rollen en schermindeling.
3. Gebruik in de app en via MCP dezelfde regels voor het combineren van standaardonderdelen en herbruikbare onderdelen. Verander bestaande schermen alleen voor zover de gebruiker vraagt. Hergebruik bestaande componenten en acties. Doe de kleinste passende wijziging.
4. Voeg onderdelen in het bestaande scherm of op een nieuw scherm toe. Behoud gewone formulierlogica en serveracties. Tijdelijke keuzes mogen lokaal blijven. Bewaarde wijzigingen gaan via toegestane acties en toegangsregels.
5. Beschrijf in gewone taal wat de gebruiker kan proberen en wat is gecontroleerd. Bij een geblokkeerde functie blijft de rest van de app bruikbaar. Het beheer van bronbestanden blijft optioneel voor specialisten.

**Klaar wanneer** dezelfde opdracht in een lege app, een app uit een sjabloon en een oudere app zonder projectbestanden kan starten zonder een technische keuze of verplichte configuratie.

### Fase D · Veilig bouwen, bekijken en herstellen

Een standaardinstallatie gebruikt de meegeleverde compiler op Linux met Landlock en seccomp. Als de server de afscherming niet kan afdwingen, stopt de build met `BF3004`. De beheerder controleert dan het installatiebeeld, de meegeleverde starter, de kernel en het containerbeleid. De gebruiker hoeft geen beveiliging uit te schakelen of een variabele te zetten.

Een update van Bee Flow kan de compiler wijzigen. Een eerder gepubliceerd project blijft dan zijn opgeslagen bestanden gebruiken. Bij het opslaan van een wijziging controleert de server of het concept opnieuw gebouwd moet worden. Een verouderd project of een oude pakketlijst zonder versiecontrole kan vóór een nieuwe publicatie een nieuwe build en tests nodig hebben. Het vrijgeven van een extra bibliotheek op dezelfde compiler laat een aantoonbaar geldige build zonder die afhankelijkheid bruikbaar.

| Risico | Maatregel | Controle |
| --- | --- | --- |
| Een build krijgt toegang tot de server | Alleen beheerde pakketten en invoerpaden. De server bepaalt de Vite-configuratie, plug-ins en gereedschapsversies. Beperk netwerk, bestandstoegang, tijd en geheugen. | Probeer een niet-toegestane import en een typefout. Controleer dat de laatste werkende versie bruikbaar blijft. |
| Een component leest andermans gegevens | Draai het resultaat in het afgeschermde frame. Alleen gedeclareerde gegevens en acties via de bestaande interface. Handhaaf rechten op de server, inclusief rij- en kolomrechten. | Controleer eigenaar, bouwer, lezer en onbevoegde gebruiker op dezelfde gegevens. |
| Een oudere app verandert door openen | Geen massamigratie of automatische vervanging. Verhoog de schemaversie bij opslaan alleen zover als de nieuwe onderdelen vereisen. | Vergelijk scherm-ID’s, volgorde, bestaande acties, rollen, koppelingen en opgeslagen gegevens vóór en na de uitbreiding. |
| Concept raakt productie | Koppel een geldige build aan een specifieke versie. Houd testgegevens gescheiden. Houd de gepubliceerde versie en haar bestanden beschikbaar. | Heropen na een mislukte bewerking en herstel een eerdere versie. Controleer dat het live resultaat onveranderd blijft. |
| Een test stuurt een bericht of doet een externe aanvraag | Gebruik fictieve gegevens, nagebootste antwoorden en de bestaande blokkade van uitgaand verkeer. | Controleer dat een ontbrekend antwoord tot een herkenbare fout leidt en dat niets wordt verstuurd. |
| Publieke of mobiele toepassing verliest functionaliteit | Laat bestaande publieke schermen, oudere React-blokken en de bestaande mobiele weergave intact. Nieuwe projectcomponenten volgen het beleid voor aangemelde webgebruikers. | Controleer aparte publieke en aangemelde routes. Verbreed publieke toegang nooit automatisch. |

**Klaar wanneer** een geweigerde handeling aantoonbaar niets vervangt en een opgeslagen oude versie zelfstandig blijft werken. Het aanzetten van standaardondersteuning verandert geen gebruikersrechten of pakketgoedkeuringen.

### Fase E · Optionele npm-modules in serverbeheer

Een appmaker kan om een weekoverzicht of een factuur met exacte afronding vragen. De serverbeheerder kiest welke aanvullende bibliotheken beschikbaar zijn. Deze werkversie bevat de volgende voorbeelden.

| Bibliotheek | Praktische toepassing | Standaard op een nieuwe server |
| --- | --- | --- |
| `date-fns@4.4.0` | Weekplanning en datumberekeningen | Eerst testen en toestaan |
| `decimal.js@10.6.0` | Geldbedragen en decimale afronding | Eerst testen en toestaan |
| `zod@4.6.7` | Ingevoerde gegevens controleren | Meegeleverde versie toegestaan |
| `@tanstack/react-virtual@3.14.31` | Lange lijsten efficiënt weergeven | Meegeleverde versie toegestaan |
| `recharts` | Grafieken | Niet beschikbaar. Deze release bevat hiervoor geen beoordeelde versie met een pakkettest. |

Eerder ingetrokken toestemmingen blijven van kracht. De React-runtime, TypeScript-controle en Vite-build werken zonder een van de twee optionele pakketten te activeren.

1. De serverbeheerder opent **Beheer → Modules → App-bibliotheken**. Alleen een platformbeheerder mag hier voor de hele installatie wijzigingen aanbrengen. Het scherm maakt duidelijk dat het besluit voor alle organisaties op die server geldt.
2. De beheerder kiest een aangeboden npm-pakket uit de gecontroleerde catalogus. Per pakket zijn het doel, de exacte versie, herkomst, licentie, afhankelijkheden, integriteitsinformatie en teststatus zichtbaar. De gewone appmaker hoeft niets te installeren.
3. **Versie testen** voert een vaste, vertrouwde proef uit. Die omvat typecontrole, bundelen en het tekenen van een voorbeeld in een begrensd proces. De proef verleent geen toestemming. Een fout, een nieuwere versie of een gewijzigde compiler vereist een geldige nieuwe controle voor een nieuwe goedkeuring.
4. **Toestaan** geeft de beoordeelde versie vrij voor import. Met **Intrekken** blokkeert de beheerder toekomstig gebruik volgens het publicatiebeleid. Een bestaande organisatiebeperking blijft gelden. Besluiten worden vastgelegd in het auditlog.
5. De assistent gebruikt alleen modules die voor deze app beschikbaar zijn. Gewone apps hoeven geen extra modules aan te zetten. Een beheerder kan per pakket beslissen. Een nieuw pakket mag geen bestaande app zonder die afhankelijkheid laten uitvallen of verplicht laten herbouwen.
6. Appcode kan alleen ondersteunde browsermodules importeren. Een nieuwe bibliotheek moet eerst als gecontroleerde release beschikbaar komen. Geen willekeurige installatie van een npm-naam, script, URL of archief tijdens een gebruikersverzoek. Een Node-module die zelf toegang tot bestanden, processen of netwerksockets nodig heeft valt buiten de browseromgeving. Voor bedrijfsgegevens gebruikt de app een toegestane Bee Flow-actie met rechtencontrole.
7. Behoud bestaande toegestane versies voor compatibiliteit. Een goedkeuring verandert geen bestaand gepubliceerd bestand. Na intrekken van een risicovolle bibliotheek moet de beheerder reeds gepubliceerde versies beoordelen en waar nodig vervangen of buiten gebruik stellen.

**Klaar wanneer** een beheerder een extra pakket kan testen en vrijgeven, de assistent het pas daarna kan importeren, een onbevoegde gebruiker wordt geweigerd, intrekking aantoonbaar werkt en een losstaande oudere app blijft draaien. Test ook dat de kernfuncties zonder extra modules beschikbaar blijven.

### Fase F · Ingebruikname

1. Draai gerichte regressietests, typecontrole, projectcontroles en de productiebuild. Gebruik de officiële MCP-client met een tijdelijke app, gescheiden lees- en schrijftokens en een lokale database. Controleer het scherm op desktop en telefoon.
2. Test in een afgeschermde acceptatieomgeving kopieën van werkelijk gebruikte apps. Neem ten minste een oudere formulierapp, een app met rolbeperkingen, een rapportage, een app met een oud React-blok en een gepubliceerd project mee. Gebruik geanonimiseerde gegevens.
3. Vergelijk schermen, navigatie, kritieke berekeningen en acties met de bestaande release. Voeg op een kopie één interactief onderdeel toe, bewaar, open opnieuw, voer de volledige suite uit en herstel een vorige versie.
4. Rol server en webclient als één gecontroleerde release uit. Laat de server de benodigde tabellen aanmaken. Controleer de beschikbaarheid van de compiler in het gebruikte installatiebeeld. Vernieuw de gereedschapslijst van MCP-clients.
5. Volg bouwfouten, toegangsfouten, duur van testrondes, niet-uitgevoerde controles en mislukte publicaties. Gebruik alleen technische metadata. Bij regressie stopt de uitrol en wordt de vorige werkende versie teruggezet. Bewaar projecten en gegevens. Een beheerder kan zo nodig de bestaande beleidsbeperking inzetten.

**Voorwaarde voor productie.** Geen bekende regressie in het afgesproken voorbeeldbestand, geen verruiming van rechten, geen onverklaarde lege of gedeeltelijke uitslag en een werkende herstelproef. Een lokale test kan nooit aantonen dat elke afzonderlijke klantapp ongewijzigd blijft.

## 4. Wat buiten deze wijziging blijft

- Een eigen npm-register, willekeurige buildplug-ins en onbegrensde scripts van gebruikers.
- Automatische omzetting van alle bestaande schermen naar React of het overschrijven van gepubliceerde apps.
- Stilzwijgend publiceren, verwijderen van bestaande klanttests of toegang geven aan nieuwe gebruikers.
- Het opheffen van het aanmeldvereiste voor nieuwe projectcomponenten of een vervangende native mobiele runtime.

## 5. Uitgevoerde praktijkproeven

### Eén test verwijderen en eerdere resultaten terugvinden

De officiële MCP-client en het testpaneel gebruikten dezelfde lokale Bee Flow-servercode en tijdelijke PostgreSQL-database via PGlite. Rollen, licentie en de aangemelde testsessie waren nagebootst. De tests gebruikten tijdelijke lees- en schrijftokens. Er zijn geen klantgegevens gebruikt.

1. De MCP-client maakte twee actietests in een voorbeeldapp. De ene slaagde, de andere faalde op een bekende voorwaarde. Na een wijziging in het concept kregen de eerdere resultaten het label **Verouderd**.
2. De tester koos in de Nederlandstalige editor **Aandacht nodig → Opnieuw testen**. Alleen de eerder mislukte test werd uitgevoerd. De test slaagde en de oorspronkelijke fout was nog op te vragen via de editor en via MCP. De proef controleerde ook de datum, appversie, duur en stapdetails.
3. Een leessleutel kon de test niet verwijderen. Ook een verkeerd app-ID, een lijst met ID’s en een verouderde revisie werden geweigerd. Met een schrijftoken en de juiste gegevens verdween uitsluitend de gekozen test, met zijn revisies en opgeslagen uitslagen. De andere test bleef aanwezig.
4. In Chromium is de terugkeer naar de editor nagebootst met de zichtbaarheidsmelding van de browser. Zonder de pagina te herladen verdween de test ook uit de lijst. Het open paneel liet geen bewerkbare kopie zien.
5. Bij het terugzetten van een versie zonder omschreven doel werden het latere doel en de bijbehorende bevestiging gewist. Bij een gewone MCP-wijziging zonder opgegeven doel bleven ze juist behouden.

### Een oudere app uitbreiden

Een eerder gepubliceerde voorbeeldapp uit schemaversie 3 is via de Studio-MCP-server gelezen en uitgebreid met een getypeerde React-component. Opvragen veranderde niets. De controle vergeleek de opgeslagen app met het nieuwe concept. De twee schermen hielden dezelfde volgorde, navigatie, rollen en vormgeving. De bestaande actie en knoppen bleven behouden en het tweede scherm bleef volledig gelijk. Een opzettelijke TypeScript-fout werd geweigerd. Het vorige bronbestand, het werkende concept en de gepubliceerde versie bleven intact.

De browserproef gebruikte het gegenereerde bestand in de eigen Bee Flow-weergave. Op desktop en op een scherm van 375 pixels reageerden de bestaande actieknop en de nieuwe React-knop naast elkaar. Beide ingesloten browserframes kregen alleen de sandboxtoestemming `allow-scripts`. De proef controleerde dat geen externe netwerkverzoeken werden gedaan.

Een aanvullende proef plaatste een intern onderdeel op een kopie van elk van de 85 voorbeeldapps. Bij 83 apps kon dat op de startpagina. Twee apps hadden een openbare startpagina. De ene had al een afgeschermd scherm voor medewerkers. De andere kreeg een nieuw intern scherm. In alle gevallen bleven de bestaande schermen, acties en toegangsregels gelijk. De controle vergeleek ook de gegevens die een anonieme bezoeker ontvangt. Daarbij mocht alleen het nummer van de schemaversie veranderen.

Die 85 proeven controleren het aanpassen, valideren en opnieuw inlezen van de appdefinitie. De compiler draait apart in de proef met de gepubliceerde voorbeeldapp. De afzonderlijk gebouwde JavaScript- en CSS-bestanden voor de weergave van apps zijn byte voor byte vergeleken met die uit de oorspronkelijke versie `c6fb39273`. Beide bestanden zijn ongewijzigd.

### Een extra bibliotheek gebruiken en intrekken

De beheerproef begon met een geblokkeerde `decimal.js@10.6.0`. Na een geslaagde pakkettest was de versie nog steeds niet toegestaan. Na afzonderlijke goedkeuring kon MCP de module in een nieuw factuuroverzicht importeren. In de browser kwam het totaal voor vier fictieve facturen uit op € 16.066,50. Na de keuze **Te laat** bleven twee facturen van samen € 5.016,00 over. De filters werkten op desktop en telefoon.

Na intrekking weigerde de publicatiecontrole het concept met die afhankelijkheid. De eerder gepubliceerde voorbeeldapp bleef ongewijzigd. Een beheerder beoordeelt al gepubliceerde versies afzonderlijk als een pakket vanwege een veiligheidsrisico is ingetrokken.

### Afscherming en omvang

De lokale host bood geen Landlock. De compiler weigerde daarom normaal op die host. De aanvullende bouwproeven liepen in een geïsoleerde Linux-machine met Landlock en seccomp, zonder extern netwerk. Een normale bouwproef lukte met de standaardlimiet. Voor de brede reeks is de bovengrens voor de bouwtijd onder emulatie verruimd. De productielimiet en de afscherming zijn ongewijzigd.

Een project met 50 schermen en 651 bestanden doorliep de eerste bouw, hergebruik van de bestaande build en afzonderlijke wijzigingen in code en opmaak. Dit toetst de werking bij grotere apps. De tijden onder emulatie voorspellen de prestaties van de eigen installatie niet.

De herstelproef onderbrak eerst een bouw, probeerde een foutieve wijziging en herstelde daarna een eerdere publicatie met behoud van recent opgeslagen gegevens. De proef overschreed in de emulator de testgrens van 90 seconden. Bij herhaling met meer tijd voor de testrunner slaagden alle negen publicatieproeven. De virtuele machine had geen browser. Daarom zijn de herstelde appdefinitie, de opgeslagen build en het bijbehorende bestand afzonderlijk met de Bee Flow-weergave in Chromium gecontroleerd. De oorspronkelijke inhoud en aangepaste tekst verschenen zonder fouten op 1280 × 800 en 390 × 844 pixels.

Tijdens de brede Linux-reeks stopte de JavaScript-engine van Node bij het starten van de tijdelijke database voor de bibliotheekroutes. Alle vier tests uit dat bestand slaagden in een afzonderlijke Linux-machine met dezelfde instellingen. De controle op de grens voor het geheugengebruik van de compiler draaide op de lokale Linux-host omdat alleen daar het hulpmiddel `prlimit` aanwezig was.

### Regressiecontroles en oplevering

Bee Flow bewaart 85 voorbeelden met samen 209 schermen in de schemaversies 1, 2, 3 en 5. Daaronder vallen 27 sjablonen. De controles gebruiken de bestaande referentiebestanden zonder die opnieuw vast te leggen. Zo kan een onbedoelde verandering in de uitvoer opvallen. Voor de controle van de vroegere formule-uitkomsten is de oorspronkelijke versie `a56d16653f` apart opgehaald.

De resultaten van verschillende reeksen overlappen. Ze horen niet bij elkaar te worden opgeteld.

| Controle | Uitkomst |
| --- | --- |
| Bestaande apps op de server | De 687 oorspronkelijke controles en de 85 nieuwe controles op het uitbreiden van een app zijn geslaagd. |
| Bestaande apps op mobiel | Alle 86 controles geslaagd. Alle 85 opgeslagen vergelijkingen van de mobiele weergavelogica kwamen overeen. |
| Studio-tests, serverroutes en opslag | Alle 577 controles geslaagd, inclusief 9 soorten tests en het bewaren van eerdere uitslagen. |
| Testpaneel van de webapp | Alle 144 controles in 22 bestanden geslaagd. |
| Typecontrole en bouw | De typecontroles van de server, webclient en mobiele app en de Vite-productiebuild zijn geslaagd. De bouw meldt bestaande waarschuwingen over de grootte van enkele bestanden en het tijdens installatie geleverde opstartscript. |
| Assistent, hulpmiddelen en Studio-routes | 1.009 geslaagd. Eén controle voor een lege catalogus is overgeslagen omdat de meegeleverde catalogus gevuld is. |
| Gerichte controle van opslaan, herstellen, bevestigen en verwijderen | 71 geslaagd, inclusief de proef met een lege doelomschrijving. |
| Webclient voor Studio, modulebeheer en gedeelde lijstweergave | Van 6.441 tests uit 669 bestanden slaagden er 6.439 direct. Twee schermtests vonden onder belasting een element niet binnen de wachttijd. In een aparte herhaling slaagden alle 58 tests van deze twee bestanden met de normale wachttijden. |
| Projectcontroles | Alle 80 snelle projectcontroles geslaagd. De aparte controle op dubbele code bleef binnen de bestaande grenzen. |
| Beveiligingscontroles | De scan van de volledige codeboom vond geen geheimen. De controle van afhankelijkheden vond geen nieuwe ernstige of kritieke meldingen ten opzichte van de vastgelegde uitgangssituatie. |
| Samenwerking tussen editor en MCP | Geslaagd met de officiële MCP-client, een tijdelijke database en de echte serverroutes voor tests. |
| Browser | De Nederlandstalige invoer, de testlijst, eerdere resultaten en revisies en het beheer van bibliotheken zijn op brede en smalle schermen gecontroleerd. |

De lokale proeven dekken de productcode voor deze functies. Er is geen externe productieomgeving aangepast. De volledige aanmelding, bedrijfslicentie en de werkelijk geïnstalleerde klantapps worden in fase F op de eigen installatie gecontroleerd.
