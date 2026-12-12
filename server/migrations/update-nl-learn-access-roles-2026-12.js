#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the lesson Rollen, rechten en wie beslist (admin-access-control) after People got its Rollen tab (Dec 2026):
 * an administrator makes roles of the organisation's own there (new or by Dupliceren als nieuwe rol), sees who has each
 * role and hands it to people and groups; Gebruiker bewerken carries Hoofdrol and Extra rollen instead of one
 * Organisatierol field; access is the sum of the main role, the additional roles and the roles of a person's groups.
 * The old Dutch taught Organisatierollen as a read-only catalogue.
 *
 * `was` is every Dutch an install may hold for the key: what the learn catalogues of the boot ladder seeded or reworded
 * (add-nl-learn-content-2026-10-translations, update-nl-learn-admin-places-2026-12 and the rest).
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch (`was`), or has no Dutch for
 * the key, so an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js),
 * after update-nl-investigate-2026-12. Manual:
 *   node server/migrations/update-nl-learn-access-roles-2026-12.js
 */

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    "learn.admin-access-control.desc": {
        was: [
            "Organisatierol versus platformrol, wat elke rol echt inhoudt en de regel tegen wezen.",
        ],
        now: "Organisatierol versus platformrol, wat elke rol echt inhoudt, een eigen rol maken en de regel tegen wezen.",
    },
    "learn.admin-access-control.two-axes.body": {
        was: [
            "Een rol instellen kost tien seconden en bepaalt daarna jarenlang stilletjes waar een collega bij kan. Niemand klaagt over te veel toegang, dus niemand zegt het je.\n\nVan Dijk Groep, een Nederlands mkb-bedrijf van zestig mensen, is net ingetrokken. Marieke, die daar de werkruimte beheert, opent **Beheerdashboard → Werkruimte → Mensen** en ziet elk lid op het tabblad **Gebruikers**. **Gebruiker bewerken** op een rij heeft het veld **Organisatierol**. Het stelt één ding in: de **organisatierol**, wat de persoon mag doen *binnen* Van Dijk Groep.\n\nEen tweede rol leeft elders: de **platformrol**, in handen van degene die de Bee Flow-installatie beheert. Dat veld biedt hem nooit aan: de server weigert met *\"Cannot assign super admin role\"* en weigert een verhuizing naar een andere organisatie op dezelfde manier.\n\nAlles hier vormt je eigen tenant. Niets hier reikt erbuiten.",
            "Een rol instellen kost tien seconden en bepaalt daarna jarenlang stilletjes waar een collega bij kan. Niemand klaagt over te veel toegang, dus niemand zegt het je.\n\nVan Dijk Groep, een Nederlands mkb-bedrijf van zestig mensen, is net ingetrokken. Marieke, die daar de werkruimte beheert, opent **Instellingen → Organisatie → Gebruikers & groepen** en ziet op elke ledenrij een gekleurde rolchip. Het potlood naast een rij (**Rol wijzigen**) verandert die chip in een keuzelijst. Het stelt één ding in: de **organisatierol**, wat de persoon mag doen *binnen* Van Dijk Groep.\n\nEen tweede rol leeft elders: de **platformrol**, in handen van degene die de Bee Flow-installatie beheert. Deze keuzelijst biedt hem nooit aan: de server weigert met *\"Cannot assign super admin role\"* en weigert een verhuizing naar een andere organisatie op dezelfde manier.\n\nAlles hier vormt je eigen tenant. Niets hier reikt erbuiten.",
            "Een rol instellen kost tien seconden en bepaalt daarna jarenlang stilletjes waar een collega bij kan. Niemand klaagt over te veel toegang, dus niemand zegt het je.\n\nVan Dijk Groep, een Nederlands mkb-bedrijf van zestig mensen, is net ingetrokken. Marieke, die daar de werkruimte beheert, opent **Beheerdashboard → Beveiliging → Gebruikers** en ziet op elke ledenrij een gekleurde rolchip. Het potlood naast een rij (**Rol wijzigen**) verandert die chip in een keuzelijst. Het stelt één ding in: de **organisatierol**, wat de persoon mag doen *binnen* Van Dijk Groep.\n\nEen tweede rol leeft elders: de **platformrol**, in handen van degene die de Bee Flow-installatie beheert. Deze keuzelijst biedt hem nooit aan: de server weigert met *\"Cannot assign super admin role\"* en weigert een verhuizing naar een andere organisatie op dezelfde manier.\n\nAlles hier vormt je eigen tenant. Niets hier reikt erbuiten.",
            "Een rol instellen kost tien seconden en bepaalt daarna jarenlang stilletjes waar een collega bij kan. Niemand klaagt over te veel toegang, dus niemand zegt het je.\n\nVan Dijk Groep, een Nederlands mkb-bedrijf van zestig mensen, is net ingetrokken. Marieke, die daar de werkruimte beheert, opent **Beheer → Mensen** en ziet elk lid op het tabblad **Gebruikers**. **Gebruiker bewerken** op een rij heeft het veld **Organisatierol**. Het stelt één ding in: de **organisatierol**, wat de persoon mag doen *binnen* Van Dijk Groep.\n\nEen tweede rol leeft elders: de **platformrol**, in handen van degene die de Bee Flow-installatie beheert. Dat veld biedt hem nooit aan: de server weigert met *\"Cannot assign super admin role\"* en weigert een verhuizing naar een andere organisatie op dezelfde manier.\n\nAlles hier vormt je eigen tenant. Niets hier reikt erbuiten.",
        ],
        now: "Een rol instellen kost tien seconden en bepaalt daarna jarenlang stilletjes waar een collega bij kan. Niemand klaagt over te veel toegang, dus niemand zegt het je.\n\nVan Dijk Groep, een Nederlands mkb-bedrijf van zestig mensen, is net ingetrokken. Marieke, die daar de werkruimte beheert, opent **Beheer → Mensen** en ziet elk lid op het tabblad **Gebruikers**. **Gebruiker bewerken** op een rij heeft **Hoofdrol** en **Extra rollen**. Samen stellen ze één ding in: de **organisatierol**, wat de persoon mag doen *binnen* Van Dijk Groep.\n\nEen tweede rol leeft elders: de **platformrol**, in handen van degene die de Bee Flow-installatie beheert. Dat veld biedt hem nooit aan: de server weigert met *\"Cannot assign super admin role\"* en weigert een verhuizing naar een andere organisatie op dezelfde manier.\n\nAlles hier vormt je eigen tenant. Niets hier reikt erbuiten.",
    },
    "learn.admin-access-control.six-roles.body": {
        was: [
            "Achter dat veld zit een gewone standaard **Gebruiker**, daarna zes benoemde organisatierollen, van smal naar breed:\n\n- **Lid**: de basis van de benoemde rollen. Chat, persoonlijke notitieboeken en rijen lezen en schrijven in tabellen die met hen zijn gedeeld. Het is niet \"geen toegang\".\n- **Agent Ontwerper**: maakt agents, skills en kennisbanken en gebruikt gedeelde tabellen.\n- **Agent Admin**: hetzelfde, plus **Datatabellen beheren** (maken, wijzigen, delen, verwijderen) en de configuratie van de agentpijplijn.\n- **Functionaris voor gegevensbescherming**: toezicht op compliance: het Compliance Center, niets operationeels.\n- **ISMS interne auditor**: dezelfde weergave, voor interne ISO 27001-audits.\n- **Organisatiebeheerder**: gebruikers, groepen, Privacy Shield, monitoring, abonnementen, alles.\n\nBij Van Dijk Groep hebben de meeste mensen **Lid** nodig. Dat is het normale antwoord, geen krenterige.",
            "Achter dat potlood zit een gewone standaard **Gebruiker**, daarna zes benoemde organisatierollen, van smal naar breed:\n\n- **Lid**: de basis van de benoemde rollen. Chat, persoonlijke notitieboeken en rijen lezen en schrijven in tabellen die met hen zijn gedeeld. Het is niet \"geen toegang\".\n- **Agent Ontwerper**: maakt agents, skills en kennisbanken en gebruikt gedeelde tabellen.\n- **Agent Admin**: hetzelfde, plus **Datatabellen beheren** (maken, wijzigen, delen, verwijderen) en de configuratie van de agentpijplijn.\n- **Functionaris voor gegevensbescherming**: toezicht op compliance: het Compliance Center, niets operationeels.\n- **ISMS interne auditor**: dezelfde weergave, voor interne ISO 27001-audits.\n- **Organisatiebeheerder**: gebruikers, groepen, Privacy Shield, monitoring, abonnementen, alles.\n\nBij Van Dijk Groep hebben de meeste mensen **Lid** nodig. Dat is het normale antwoord, geen krenterige.",
        ],
        now: "Achter **Hoofdrol** zit een gewone standaard **Gebruiker**, daarna zes ingebouwde organisatierollen, van smal naar breed:\n\n- **Lid**: de basis van de benoemde rollen. Chat, persoonlijke notitieboeken en rijen lezen en schrijven in tabellen die met hen zijn gedeeld. Het is niet \"geen toegang\".\n- **Agent Ontwerper**: maakt agents, skills en kennisbanken en gebruikt gedeelde tabellen.\n- **Agent Admin**: hetzelfde, plus **Datatabellen beheren** (maken, wijzigen, delen, verwijderen) en de configuratie van de agentpijplijn.\n- **Functionaris voor gegevensbescherming**: toezicht op compliance: het Compliance Center, niets operationeels.\n- **ISMS interne auditor**: dezelfde weergave, voor interne ISO 27001-audits.\n- **Organisatiebeheerder**: gebruikers, groepen, Privacy Shield, monitoring, abonnementen, alles.\n\nDaaronder staan de rollen die je organisatie zelf maakte op het tabblad **Rollen**, voor werk waar de zes niet bij passen.\n\nBij Van Dijk Groep hebben de meeste mensen **Lid** nodig. Dat is het normale antwoord, geen krenterige.",
    },
    "learn.admin-access-control.q-roles-tab.q": {
        was: [
            "Van Dijk Groep wil dat Bilal ook tabellen kan maken en verwijderen. Je opent het tabblad Organisatierollen in Mensen om dat recht aan Agent Editor toe te voegen. Wat kun je daar doen?",
            "Van Dijk Groep wil dat Bilal ook tabellen kan maken en verwijderen. Je opent het tabblad Rollen in Gebruikers & groepen om dat recht aan Agent Editor toe te voegen. Wat kun je daar doen?",
        ],
        now: "Van Dijk Groep wil dat Bilal, een Agent Editor, ook tabellen kan maken en verwijderen. Voor niemand anders mag er iets veranderen. Je opent het tabblad Rollen in Mensen. Wat is de smalste oplossing?",
    },
    "learn.admin-access-control.q-roles-tab.explanation": {
        was: [
            "De catalogus is documentatie, geen bedieningspaneel. De echte handeling zit op het tabblad Gebruikers: Agent Admin is Agent Editor plus tabelbeheer (en de pijplijnconfiguratie), dus Bilal één stap omhoog zetten is de smalste oplossing.",
        ],
        now: "Een kopie van Agent Editor met één extra recht geeft Bilal precies wat hij nodig heeft, en voor niemand anders verandert er iets. Agent Admin werkt ook, maar geeft er ook de pijplijnconfiguratie bij. Een rol met alleen Datatabellen beheren, gegeven als extra rol, is net zo smal.",
    },
    "learn.admin-access-control.q-roles-tab.choice.a.label": {
        was: [
            "Niets: het is een alleen-lezen catalogus. Verbreed Bilal in plaats daarvan op het tabblad Gebruikers, één rol omhoog.",
        ],
        now: "Dupliceer Agent Editor als nieuwe rol, vink in de kopie Datatabellen beheren aan en geef Bilal de kopie in plaats van Agent Editor.",
    },
    "learn.admin-access-control.q-roles-tab.choice.b.label": {
        was: [
            "Klik op het recht Datatabellen beheren bij Agent Editor en zet het aan voor je organisatie.",
        ],
        now: "Open Agent Editor zelf en vink Datatabellen beheren aan.",
    },
    "learn.admin-access-control.q-roles-tab.choice.b.feedback": {
        was: [
            "Er zijn daar geen schakelaars. Het tabblad toont elke rol, het aantal mensen dat hem heeft, de beschrijving en de rechten, en de eigen ondertitel zegt \"Wijs rollen toe op het tabblad Gebruikers\".",
        ],
        now: "Een ingebouwde rol kun je bewerken, maar de wijziging geldt dan voor elke Agent Editor in Van Dijk Groep, niet alleen voor Bilal.",
    },
    "learn.admin-access-control.q-roles-tab.choice.c.label": {
        was: [
            "Dupliceer Agent Editor naar een aangepaste rol voor Van Dijk Groep met één extra recht.",
        ],
        now: "Niets: het tabblad Rollen somt de rollen alleen op, dus maak Bilal Organisatiebeheerder op het tabblad Gebruikers.",
    },
    "learn.admin-access-control.q-roles-tab.choice.c.feedback": {
        was: [
            "Rollen worden voor de hele installatie gedefinieerd, niet per organisatie, en er een maken of bewerken is een handeling voor de platformbeheerder. Een organisatiebeheerder heeft hier geen knop om te maken, bewerken of verwijderen.",
        ],
        now: "Op het tabblad Rollen maak je rollen en deel je ze uit. En Organisatiebeheerder zou Bilal elk account en elke instelling van de organisatie geven.",
    },
    "learn.admin-access-control.q-roles-tab.choice.d.label": {
        was: [
            "Wijs Bilal daar zijn nieuwe rol toe, waarmee de rechten tegelijk op hem worden toegepast.",
        ],
        now: "Maak een nieuwe rol met alleen Datatabellen beheren en maak die de hoofdrol van Bilal.",
    },
    "learn.admin-access-control.q-roles-tab.choice.d.feedback": {
        was: [
            "Toewijzen gebeurt op het tabblad Gebruikers, in Gebruiker bewerken op de rij van de persoon (Organisatierol). Het tabblad Organisatierollen legt alleen uit wat elke rol inhoudt.",
            "Toewijzen gebeurt op het tabblad Gebruikers, met het potlood op de rij van de persoon (\"Rol wijzigen\"). Het tabblad Rollen legt alleen uit wat elke rol inhoudt.",
        ],
        now: "Een hoofdrol vervangt de rol die hij heeft, dus hij zou geen agents meer kunnen bouwen. Als extra rol bovenop Agent Editor had dezelfde rol wel gewerkt.",
    },
    "learn.admin-access-control.stacking.body": {
        was: [
            "De effectieve rechten van een persoon zijn de **vereniging** van vier bronnen:\n\n1. hun eigen organisatierol;\n2. rechten die direct zijn ingesteld op een groep waartoe ze behoren;\n3. rollen die aan die groepen zijn gekoppeld;\n4. de eigen **Groepsrol** van een groep, die een rol uitwaaiert naar elk lid.\n\nMachtigingen komen er alleen bij. Niets in deze stapel trekt iets af, dus een te brede rol kun je niet herstellen door iemand naar een smallere groep te verplaatsen: je wijzigt de rol, of er verandert niets. Onderaan houdt elk ingelogd account toegang tot chat.\n\nEén instelling werkt de andere kant op: de **Toegestane niveaus** van een groep beperken welke modelniveaus (welke klassen AI-modellen) de leden mogen kiezen. Die beperking zit in de groep, dus lid zijn van een tweede, onbeperkte groep verbreedt haar weer.",
        ],
        now: "De effectieve rechten van een persoon zijn de **vereniging** van drie bronnen:\n\n1. hun eigen **hoofdrol** en eventuele **extra rollen**;\n2. rechten die direct zijn ingesteld op een groep waartoe ze behoren;\n3. de rollen van die groepen: de hoofdrol en de extra rollen van een groep waaieren uit naar elk lid.\n\nMachtigingen komen er alleen bij. Niets in deze stapel trekt iets af, dus een te brede rol kun je niet herstellen door iemand naar een smallere groep te verplaatsen: je wijzigt de rol, of er verandert niets. Onderaan houdt elk ingelogd account toegang tot chat.\n\nEén instelling werkt de andere kant op: de **Toegestane niveaus** van een groep beperken welke modelniveaus (welke klassen AI-modellen) de leden mogen kiezen. Die beperking zit in de groep, dus lid zijn van een tweede, onbeperkte groep verbreedt haar weer.",
    },
    "learn.admin-access-control.second-screen.body": {
        was: [
            "**Mensen** heeft een tabblad voor elk deel van het werk: **Gebruikers**, **Uitnodigingen**, **Groepen** en **Organisatierollen**. Het rollentabblad legt alleen uit wat elke rol inhoudt; de accounts zelf staan op het tabblad **Gebruikers**, dat een Organisatiebeheerder bereikt omdat die rol gebruikersbeheer omvat. Marieke vindt daar vijf dingen die ze nergens anders kan doen:\n\n- **Nieuwe gebruiker toevoegen**: een werkruimteaccount dat ze zelf typt: Gebruikersnaam, Weergavenaam en Wachtwoord, daarna **Gebruiker toevoegen**. Handig voor een collega zonder werkmailbox; iedereen anders krijgt **Gebruiker uitnodigen**.\n- **Gebruiker bewerken**: naam, e-mail, groepen en **Nieuw wachtwoord (leeg laten om te behouden)**.\n- **Tweestapsverificatie resetten?**: *\"Hun authenticator en herstelcodes werken direct niet meer; ze worden gevraagd zich opnieuw aan te melden bij hun volgende aanmelding.\"*\n- **Deze gebruiker verwijderen?**: *\"Het account wordt verwijderd en kan niet worden hersteld.\"*\n- **Deze groep verwijderen?**: *\"Leden houden hun accounts maar verliezen wat deze groep hun gaf.\"* De ingebouwde groepen Admins en Users hebben helemaal geen verwijderknop.",
            "Gebruikers & groepen bepaalt wat mensen mogen doen. Het maakt, bewerkt of verwijdert nooit een account: het potlood daar heet **Rol wijzigen** en meer opent het niet.\n\nDe accounts zelf wonen op een tweede scherm, **Beheer → Beveiliging → Gebruikers**, dat een Organisatiebeheerder bereikt omdat die rol het recht security-admin heeft. Marieke vindt daar vijf dingen die ze nergens anders kan doen:\n\n- **Nieuwe gebruiker toevoegen**: een werkruimteaccount dat ze zelf typt: Gebruikersnaam, Weergavenaam en Wachtwoord, daarna **Gebruiker toevoegen**. Handig voor een collega zonder werkmailbox; iedereen anders krijgt **Gebruiker uitnodigen**.\n- **Gebruiker bewerken**: naam, e-mail, groepen en **Nieuw wachtwoord (leeg laten om te behouden)**.\n- **Tweestapsverificatie resetten?**: *\"Hun authenticator en herstelcodes werken direct niet meer; ze worden gevraagd zich opnieuw aan te melden bij hun volgende aanmelding.\"*\n- **Deze gebruiker verwijderen?**: *\"Het account wordt verwijderd en kan niet worden hersteld.\"*\n- **Deze groep verwijderen?**: *\"Leden houden hun accounts maar verliezen wat deze groep hun gaf.\"* De ingebouwde groepen Admins en Users hebben helemaal geen verwijderknop.",
        ],
        now: "**Mensen** heeft een tabblad voor elk deel van het werk: **Gebruikers**, **Uitnodigingen**, **Groepen** en **Rollen**. Het tabblad **Rollen** toont wie elke rol heeft en wat die toestaat, maakt nieuwe rollen en geeft een rol aan mensen en groepen; de accounts zelf staan op het tabblad **Gebruikers**, dat een Organisatiebeheerder bereikt omdat die rol gebruikersbeheer omvat. Marieke vindt daar vijf dingen die ze nergens anders kan doen:\n\n- **Nieuwe gebruiker toevoegen**: een werkruimteaccount dat ze zelf typt: Gebruikersnaam, Weergavenaam en Wachtwoord, daarna **Gebruiker toevoegen**. Handig voor een collega zonder werkmailbox; iedereen anders krijgt **Gebruiker uitnodigen**.\n- **Gebruiker bewerken**: naam, e-mail, groepen, **Hoofdrol** en **Extra rollen**, en **Nieuw wachtwoord (leeg laten om te behouden)**.\n- **Tweestapsverificatie resetten?**: *\"Hun authenticator en herstelcodes werken direct niet meer; ze worden gevraagd zich opnieuw aan te melden bij hun volgende aanmelding.\"*\n- **Deze gebruiker verwijderen?**: *\"Het account wordt verwijderd en kan niet worden hersteld.\"*\n- **Deze groep verwijderen?**: *\"Leden houden hun accounts maar verliezen wat deze groep hun gaf.\"* De ingebouwde groepen Admins en Users hebben helemaal geen verwijderknop.",
    },
    "learn.admin-access-control.order-offboard.item.demote.label": {
        was: [
            "Open bij Mensen → Gebruikers Gebruiker bewerken op Rubens rij en zet zijn Organisatierol op Lid.",
            "Gebruik bij Gebruikers & groepen het potlood op Rubens rij en zet hem op Lid.",
        ],
        now: "Open bij Mensen → Gebruikers Gebruiker bewerken op Rubens rij, zet zijn Hoofdrol op Lid en haal zijn Extra rollen weg.",
    },
    "learn.admin-access-control.q-which-screen.explanation": {
        was: [
            "Eén pagina, vier tabbladen. Op het tabblad Gebruikers worden accounts toegevoegd, bewerkt, ontgrendeld en verwijderd, en daar stel je ook de rol in; Organisatierollen legt de rollen alleen uit. Weten op welk tabblad je zit, scheelt je zoeken naar een knop die er nooit was.",
            "Twee schermen, twee taken. Gebruikers & groepen gaat over rollen, groepen en machtigingen; Beheer → Beveiliging → Gebruikers is waar accounts zelf worden toegevoegd, bewerkt, ontgrendeld en verwijderd. Weten op welk scherm je zit, scheelt je zoeken naar een knop die er nooit was.",
        ],
        now: "Eén pagina, vier tabbladen. Op het tabblad Gebruikers worden accounts toegevoegd, bewerkt, ontgrendeld en verwijderd, en daar stel je ook de hoofdrol in; op het tabblad Rollen maak je rollen en deel je extra rollen uit. Weten op welk tabblad je zit, scheelt je zoeken naar een knop die er nooit was.",
    },
    "learn.admin-access-control.q-which-screen.choice.b.label": {
        was: [
            "De rol op het tabblad Organisatierollen; het wachtwoord en de 2FA-reset op het tabblad Gebruikers.",
            "Alle drie bij Instellingen → Organisatie → Gebruikers & groepen: het potlood op de rij opent alles over die persoon.",
            "Alle drie bij Beheerdashboard → Beveiliging → Gebruikers: het potlood op de rij opent alles over die persoon.",
        ],
        now: "De rol op het tabblad Rollen; het wachtwoord en de 2FA-reset op het tabblad Gebruikers.",
    },
    "learn.admin-access-control.q-which-screen.choice.b.feedback": {
        was: [
            "Het tabblad Organisatierollen is een catalogus: het somt op wat elke rol inhoudt en zegt \"Wijs rollen toe op het tabblad Gebruikers\". De rol stel je in waar je het account bewerkt, in Gebruiker bewerken.",
            "Het potlood daar heet \"Rol wijzigen\" en opent alleen de keuzelijst met rollen. Gebruikers & groepen heeft helemaal geen accountvensters: geen Nieuwe gebruiker toevoegen, geen Gebruiker bewerken, geen \"Deze gebruiker verwijderen?\" en geen \"Tweestapsverificatie resetten?\".",
        ],
        now: "Op het tabblad Rollen deel je extra rollen uit, maar iemands hoofdrol wijzig je waar je het account bewerkt: Gebruiker bewerken op het tabblad Gebruikers.",
    },
    "learn.admin-access-control.q-which-screen.choice.d.label": {
        was: [
            "De rol op het tabblad Organisatierollen; beide resets onder Instellingen → Beveiliging.",
            "De rol op het tabblad Rollen van Gebruikers & groepen; beide resets onder Instellingen → Beveiliging.",
            "De rol op het tabblad Organisatierollen; beide resets onder je eigen Instellingen → Account.",
        ],
        now: "De rol op het tabblad Rollen; beide resets onder je eigen Instellingen → Account.",
    },
    "learn.admin-access-control.q-which-screen.choice.d.feedback": {
        was: [
            "Het tabblad Organisatierollen is een alleen-lezen catalogus die zegt dat je rollen toewijst op het tabblad Gebruikers, en Instellingen → Beveiliging is je eigen account: het raakt nooit het wachtwoord of de authenticator van iemand anders.",
            "Het tabblad Rollen is een alleen-lezen catalogus die zegt dat je rollen toewijst op het tabblad Gebruikers, en Instellingen → Beveiliging is je eigen account: het raakt nooit het wachtwoord of de authenticator van iemand anders.",
            "Het tabblad Organisatierollen is een alleen-lezen catalogus die zegt dat je rollen toewijst op het tabblad Gebruikers, en Inloggen en beveiliging onder Instellingen → Account is je eigen account: het raakt nooit het wachtwoord of de authenticator van iemand anders.",
        ],
        now: "Een hoofdrol stel je in bij Gebruiker bewerken op het tabblad Gebruikers, en Inloggen en beveiliging onder Instellingen → Account is je eigen account: het raakt nooit het wachtwoord of de authenticator van iemand anders.",
    },
    "learn.admin-access-control.do-fix.instruction": {
        was: [
            "Open Mensen en lees de rollen op het tabblad Gebruikers door. Zoek één collega met een bredere rol dan het werk nodig heeft, vaak een Organisatiebeheerder die alleen agents bouwt, en gebruik Gebruiker bewerken op die rij om de smalste Organisatierol in te stellen die nog past. Past elke rol al, open dan Gebruiker bewerken bij een collega die Lid is en bevestig die keuze. Laat minstens één actieve Organisatiebeheerder staan: jij telt mee, dus verklein je eigen rij niet.",
            "Open Gebruikers & groepen en lees de rolkolom door. Zoek één collega met een bredere rol dan het werk nodig heeft, vaak een Organisatiebeheerder die alleen agents bouwt, en gebruik het potlood op die rij om de smalste rol in te stellen die nog past. Past elke rol al, open dan het potlood bij een collega die Lid is en bevestig die keuze. Laat minstens één actieve Organisatiebeheerder staan: jij telt mee, dus verklein je eigen rij niet.",
        ],
        now: "Open Mensen en lees de rollen op het tabblad Gebruikers door. Zoek één collega met een bredere rol dan het werk nodig heeft, vaak een Organisatiebeheerder die alleen agents bouwt, en gebruik Gebruiker bewerken op die rij om de smalste Hoofdrol in te stellen die nog past. Past elke rol al, open dan Gebruiker bewerken bij een collega die Lid is en bevestig die keuze. Laat minstens één actieve Organisatiebeheerder staan: jij telt mee, dus verklein je eigen rij niet.",
    },
    "learn.admin-access-control.recap.body": {
        was: [
            "- **Kies een rol op basis van het werk, niet van anciënniteit.** Lid voor de meeste mensen, Agent Editor voor bouwers, Agent Admin wanneer ze tabellen beheren, FG of ISMS interne auditor voor toezicht, Organisatiebeheerder alleen voor wie de organisatie runt.\n- **Lees toegang als een som.** Rol plus groepen plus groepsrollen, altijd optellend. Kan iemand te veel, verklein dan de rol: een kleinere groep helpt niet.\n- **Ken je tabbladen.** Op Mensen voegt het tabblad Gebruikers accounts toe, bewerkt, ontgrendelt en verwijdert ze en stelt hun rol in; Organisatierollen legt uit wat elke rol inhoudt. Promoveer voordat je terugtreedt, draag over voordat je verwijdert, en behandel Afwijzen, \"Deze gebruiker verwijderen?\" en een wachtwoordreset door een beheerder als deuren zonder terugweg.",
            "- **Kies een rol op basis van het werk, niet van anciënniteit.** Lid voor de meeste mensen, Agent Editor voor bouwers, Agent Admin wanneer ze tabellen beheren, FG of ISMS interne auditor voor toezicht, Organisatiebeheerder alleen voor wie de organisatie runt.\n- **Lees toegang als een som.** Rol plus groepen plus groepsrollen, altijd optellend. Kan iemand te veel, verklein dan de rol: een kleinere groep helpt niet.\n- **Ken je twee schermen.** Gebruikers & groepen wijzigt rollen; Beheer → Beveiliging → Gebruikers voegt accounts toe, bewerkt, ontgrendelt en verwijdert ze. Promoveer voordat je terugtreedt, draag over voordat je verwijdert, en behandel Afwijzen, \"Deze gebruiker verwijderen?\" en een wachtwoordreset door een beheerder als deuren zonder terugweg.",
        ],
        now: "- **Kies een rol op basis van het werk, niet van anciënniteit.** Lid voor de meeste mensen, Agent Editor voor bouwers, Agent Admin wanneer ze tabellen beheren, FG of ISMS interne auditor voor toezicht, Organisatiebeheerder alleen voor wie de organisatie runt, en een eigen rol als geen van de zes past.\n- **Lees toegang als een som.** Hoofdrol plus extra rollen plus groepen en hun rollen, altijd optellend. Kan iemand te veel, verklein dan de rol: een kleinere groep helpt niet.\n- **Ken je tabbladen.** Op Mensen voegt het tabblad Gebruikers accounts toe, bewerkt, ontgrendelt en verwijdert ze en stelt hun hoofdrol in; Rollen toont wie elke rol heeft, maakt nieuwe rollen en deelt extra rollen uit. Promoveer voordat je terugtreedt, draag over voordat je verwijdert, en behandel Afwijzen, \"Deze gebruiker verwijderen?\" en een wachtwoordreset door een beheerder als deuren zonder terugweg.",
    },
    "learn.check.org-role-set.narrowed.hint": {
        was: [
            "Gebruik Gebruiker bewerken op de rij van een collega en kies Lid, Agent-editor, Agent-beheerder, Functionaris gegevensbescherming of Interne ISMS-auditor.",
            "Gebruik het potlood op de rij van een collega en kies Lid, Agent-editor, Agent-beheerder, Functionaris gegevensbescherming of Interne ISMS-auditor.",
        ],
        now: "Gebruik Gebruiker bewerken op de rij van een collega en zet de Hoofdrol op Lid, Agent-editor, Agent-beheerder, Functionaris gegevensbescherming of Interne ISMS-auditor.",
    },
});

/**
 * The mutation itself, on a copy of the 'nl' blob. Pure, so the store's mutator may run it more than once.
 * @param {Record<string, string>} merged
 */
function applyNl(merged) {
    let reworded = 0;
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        // Missing -> write the current text; still the old shipped text -> replace; anything else is the workspace's own.
        if (!merged[key] || was.includes(merged[key])) {
            if (merged[key] !== now) reworded++;
            merged[key] = now;
        }
    }
    return { merged, reworded };
}

async function up() {
    const languageStore = require('../stores/languageStore');
    let reworded = 0;
    await languageStore.mutateGUITranslations('nl', (/** @type {Record<string, string>} */ current) => {
        const result = applyNl(current);
        reworded = result.reworded;
        return result.merged;
    });
    if (reworded > 0) {
        console.log(`[Migration] update-nl-learn-access-roles-2026-12 applied (${reworded} reworded)`);
    }
    return { reworded };
}

module.exports = { up, applyNl, NL_REWORDED };

if (require.main === module) {
    up().then(() => process.exit(0)).catch((e) => {
        console.error('Migration failed:', e);
        process.exit(1);
    });
}
