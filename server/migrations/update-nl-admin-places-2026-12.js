#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for copy that named admin places by their old names (Dec 2026). The
 * admin dashboard is now the Admin workspace of the app shell, its menu pages
 * with tabs; a text that sends someone there says "Beheer → <pagina>" or
 * "Beheer → <pagina> → <tabblad>", with the names the menu shows:
 *   - Gebruikers en groepen (Beveiliging → Gebruikers, Instellingen →
 *     Organisatie → Gebruikers & groepen) is Beheer → Mensen, groups on its
 *     Groepen tab; organisations are made under Beheer → Organisaties;
 *   - "Beheerdashboard → Werkruimte / Hele server / <groep> → <pagina>", AI
 *     Config, de beveiligingsinstellingen, Beheer, Beveiliging, SSO and
 *     Toegang › Plafond become the page (and tab) as the menu names it;
 *   - headings in the admin pages lose their leading emoji;
 *   - two lessons quote the Access page's no-groups sentence word for word:
 *     the quote follows the new sentence.
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch
 * (`was`), or has no Dutch for the key, so an admin's own wording stays.
 * Idempotent. Auto-runs from server boot (boot/bootMigrations.js), after the
 * catalogues whose Dutch it rewords. Four keys live in namespace files
 * (i18n/defaults/nl/org_signin.json, sso_licence.json, admin_platform.json),
 * which carry the same new text. Manual:
 *   node server/migrations/update-nl-admin-places-2026-12.js
 */

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    "admin_org.access_matrix_users_groups": {
        was: ["Gebruikers en groepen"],
        now: "Beheer → Mensen → Groepen",
    },
    "support.access.no_groups": {
        was: ["Je organisatie heeft nog geen groepen. Maak groepen aan via Instellingen → Organisatie → Gebruikers & groepen."],
        now: "Je organisatie heeft nog geen groepen. Maak groepen aan via Beheer → Mensen → Groepen.",
    },
    "settings.users_groups": {
        was: ["Gebruikers & groepen"],
        now: "Mensen",
    },
    "settings.n8n.users_groups": {
        was: ["Gebruikers en groepen"],
        now: "Beheer → Mensen → Groepen",
    },
    "mcp_library.access.groups_none": {
        was: ["Je organisatie heeft nog geen groepen. Maak ze aan onder Gebruikers en groepen."],
        now: "Je organisatie heeft nog geen groepen. Maak ze aan bij Beheer → Mensen → Groepen.",
    },
    "studio_apps_edit.audience.no_groups": {
        was: ["Je organisatie heeft nog geen groepen — maak ze aan in de organisatie-instellingen, of publiceer voor de hele organisatie."],
        now: "Je organisatie heeft nog geen groepen — maak ze aan in Beheer → Mensen → Groepen, of publiceer voor de hele organisatie.",
    },
    "studio_apps_edit.roles.no_groups": {
        was: ["Je organisatie heeft nog geen groepen — maak ze aan in de organisatie-instellingen."],
        now: "Je organisatie heeft nog geen groepen — maak ze aan in Beheer → Mensen → Groepen.",
    },
    "datatables.scope_org_not_permitted": {
        was: ["Eén voor de hele organisatie maken vereist een recht dat dit account niet heeft — een beheerder geeft het onder Organisatie → Rollen."],
        now: "Eén voor de hele organisatie maken vereist een recht dat dit account niet heeft — een beheerder geeft het onder Beheer → Mensen → Organisatierollen.",
    },
    "admin_subscriptions.orgs_none_desc": {
        was: ["Maak eerst organisaties aan onder Beveiliging → Gebruikers en kom dan hier terug om abonnementen toe te wijzen."],
        now: "Maak eerst organisaties aan onder Beheer → Organisaties en kom dan hier terug om abonnementen toe te wijzen.",
    },
    "admin.shield_no_orgs": {
        was: ["Geen organisaties gevonden. Maak er eerst een aan bij Gebruikersbeheer."],
        now: "Geen organisaties gevonden. Maak er eerst een aan bij Beheer → Organisaties.",
    },
    "compliance.checks.iso_access_control.fix": {
        was: ["Herstel het toegangsregister, de drifttest en de rolomschrijvingen die met de server worden meegeleverd, en bekijk bij Beheerdashboard → Werkruimte → Mensen wie beheerdersrollen heeft."],
        now: "Herstel het toegangsregister, de drifttest en de rolomschrijvingen die met de server worden meegeleverd, en bekijk bij Beheer → Mensen wie beheerdersrollen heeft.",
    },
    "compliance.checks.iso_secure_auth.fix": {
        was: ["Schakel een single sign-on-provider (Google, Microsoft of Nextcloud) in bij Beheerdashboard → Hele server → Aanmelden en SSO en laat de ingebouwde modules voor blokkade, sessies en wachtwoordbeleid ongewijzigd."],
        now: "Schakel een single sign-on-provider (Google, Microsoft of Nextcloud) in bij Beheer → Aanmelden en SSO en laat de ingebouwde modules voor blokkade, sessies en wachtwoordbeleid ongewijzigd.",
    },
    "compliance.checks.iso_logging.fix": {
        was: ["Open Beheerdashboard → Werkruimte → Gebruik en monitoring → Activiteit en controleer of er nieuwe gebeurtenissen blijven verschijnen. Als de grootboeken leeg blijven terwijl mensen werken, controleer dan of de logging van Privacy Shield en integraties aanstaat. Inlogpogingen worden automatisch vastgelegd; een leeg inloggrootboek in een werkruimte die wordt gebruikt, betekent dat de authenticatiegebeurtenissen de database niet bereiken."],
        now: "Open Beheer → Gebruik en monitoring → Activiteit en controleer of er nieuwe gebeurtenissen blijven verschijnen. Als de grootboeken leeg blijven terwijl mensen werken, controleer dan of de logging van Privacy Shield en integraties aanstaat. Inlogpogingen worden automatisch vastgelegd; een leeg inloggrootboek in een werkruimte die wordt gebruikt, betekent dat de authenticatiegebeurtenissen de database niet bereiken.",
    },
    "compliance.checks.iso_dlp.fix": {
        was: ["Open Beheerdashboard → Hele server → Guardrailbibliotheek en schakel zowel regex-collecties als PII-detectie in. Controleer zodra er verkeer is of guardrail-gebeurtenissen (verbergingen/blokkades) in het log verschijnen."],
        now: "Open Beheer → Guardrailbibliotheek en schakel zowel regex-collecties als PII-detectie in. Controleer zodra er verkeer is of guardrail-gebeurtenissen (verbergingen/blokkades) in het log verschijnen.",
    },
    "compliance.checks.gdpr_art32_dlp.fix": {
        was: ["Open Beheerdashboard → Hele server → Guardrailbibliotheek en schakel regexcollecties, PII-detectie en moderatie in."],
        now: "Open Beheer → Guardrailbibliotheek en schakel regexcollecties, PII-detectie en moderatie in.",
    },
    "compliance.checks.aia_art13.fix": {
        was: ["Vul voor elke agent onder Beheerdashboard → AI en agents → Agents een betekenisvolle beschrijving in (minstens 30 tekens)."],
        now: "Vul voor elke agent onder Beheer → Agents een betekenisvolle beschrijving in (minstens 30 tekens).",
    },
    "compliance.checks.gdpr_art32_eff.fix": {
        was: ["Open Beheerdashboard → Beveiliging en toegang → Privacy Shield en controleer de reikwijdte en diensten van de shield; stuur een testbericht met nep-PII en bevestig dat er een gebeurtenis wordt gelogd."],
        now: "Open Beheer → Privacy Shield en controleer de reikwijdte en diensten van de shield; stuur een testbericht met nep-PII en bevestig dat er een gebeurtenis wordt gelogd.",
    },
    "compliance.checks.gdpr_art32_ear.fix": {
        was: ["Stel de omgevingsvariabelen MASTER_ENCRYPTION_KEY en SESSION_SECRET in op je server en start de server opnieuw. Kies daarna in de beheerinstellingen van de organisatie, onder Encryption, het versleutelingsniveau Managed of Zero-knowledge."],
        now: "Stel de omgevingsvariabelen MASTER_ENCRYPTION_KEY en SESSION_SECRET in op je server en start de server opnieuw. Kies daarna bij Beheer → Beveiliging → Versleuteling het versleutelingsniveau Managed of Zero-knowledge.",
    },
    "integ.google_not_configured": {
        was: ["Google Workspace is niet geconfigureerd. Vraag je platformbeheerder om de Google-client-ID en het secret in te stellen bij Beheerdashboard → Hele server → Aanmelden en SSO."],
        now: "Google Workspace is niet geconfigureerd. Vraag je platformbeheerder om de Google-client-ID en het secret in te stellen bij Beheer → Aanmelden en SSO.",
    },
    "integ.microsoft_not_configured": {
        was: ["Microsoft 365 is niet geconfigureerd. Vraag je platformbeheerder om de Microsoft-client-ID en het secret in te stellen bij Beheerdashboard → Hele server → Aanmelden en SSO."],
        now: "Microsoft 365 is niet geconfigureerd. Vraag je platformbeheerder om de Microsoft-client-ID en het secret in te stellen bij Beheer → Aanmelden en SSO.",
    },
    "integ.linkedin_not_configured": {
        was: ["LinkedIn is niet geconfigureerd. Vraag je platformbeheerder om de client-ID en het secret in te stellen bij Beheerdashboard → Hele server → Platformdiensten → Gekoppelde apps."],
        now: "LinkedIn is niet geconfigureerd. Vraag je platformbeheerder om de client-ID en het secret in te stellen bij Beheer → Platformdiensten → Gekoppelde apps.",
    },
    "integ.withings_not_configured": {
        was: ["Withings is niet geconfigureerd. Vraag je platformbeheerder om de Withings-client-ID en het secret in te stellen bij Beheerdashboard → Hele server → Platformdiensten → Gekoppelde apps."],
        now: "Withings is niet geconfigureerd. Vraag je platformbeheerder om de Withings-client-ID en het secret in te stellen bij Beheer → Platformdiensten → Gekoppelde apps.",
    },
    "integ.email_admin_languages_email_templates": {
        was: ["Beheerdashboard → Hele server → Talen → E-mailsjablonen"],
        now: "Beheer → Talen → E-mailsjablonen",
    },
    "integ.transcription_admin_ai_config_api_keys_mistral": {
        was: ["Beheerdashboard → Hele server → AI-configuratie → Aanbieders → Mistral"],
        now: "Beheer → AI-configuratie → Aanbieders → Mistral",
    },
    "support.support_inbox_check_admin_integrations_email_and": {
        was: ["Controleer Beheerdashboard → Hele server → Platformdiensten → E-mail en bevestig dat de SMTP-inloggegevens kloppen."],
        now: "Controleer Beheer → Platformdiensten → E-mail en bevestig dat de SMTP-inloggegevens kloppen.",
    },
    "nc_onboarding.nc_onboarding_wizard_settings_organisation_license_usage": {
        was: ["Beheerdashboard → Werkruimte → Licentie en gebruik"],
        now: "Beheer → Organisatie → Licentie en gebruik",
    },
    "org_signin.unavailable_not_set_up": {
        was: ["Nog niet ingesteld op deze server. Een platformbeheerder stelt dit in onder Hele server › Identiteit en toegang › Aanmelden en SSO."],
        now: "Nog niet ingesteld op deze server. Een platformbeheerder stelt dit in onder Beheer → Aanmelden en SSO.",
    },
    "tests_studio.agent_claude_key_required": {
        was: ["Agentmodus vereist de Anthropic Claude API-sleutel. Stel die in via Beheer → AI-configuratie."],
        now: "Agentmodus vereist de Anthropic Claude API-sleutel. Stel die in via Beheer → AI-configuratie → Aanbieders.",
    },
    "shield_checks.eu_desc_lead": {
        was: ["Chats gaan alleen naar AI-modellen die in de EU worden gehost (in te stellen onder AI Config → Chat Models). Geldt voor"],
        now: "Chats gaan alleen naar AI-modellen die in de EU worden gehost (in te stellen onder Beheer → AI-configuratie → Modellen). Geldt voor",
    },
    "admin_monitoring.overview_no_cost_data": {
        was: ["Geen kostendata: stel de modelprijzen in bij AI Config"],
        now: "Geen kostendata: stel de modelprijzen in bij Beheer → AI-configuratie",
    },
    "automations.data_extraction_fields.admin_ai_config_data_extraction_model": {
        was: ["Admin → AI-configuratie → Model voor gegevensextractie (configuratiesleutel: data_extraction_model)"],
        now: "Beheer → AI-configuratie → Modellen → Model voor gegevensextractie (configuratiesleutel: data_extraction_model)",
    },
    "chat.picker.sso_missing": {
        was: ["Google SSO is niet geconfigureerd. Vraag je beheerder dit in te stellen bij de beveiligingsinstellingen."],
        now: "Google SSO is niet geconfigureerd. Vraag je beheerder dit in te stellen bij Beheer → Aanmelden en SSO.",
    },
    "sso_licence.microsoft_locked_message": {
        was: ["Single sign-on met Microsoft vraagt om de SSO-functie van een Enterprise-licentie. Zonder die functie kun je de inlog-app hier en onder Beveiliging > SSO niet instellen."],
        now: "Single sign-on met Microsoft vraagt om de SSO-functie van een Enterprise-licentie. Zonder die functie kun je de inlog-app hier en onder Beheer → Aanmelden en SSO niet instellen.",
    },
    "teams_setup.fix.enter_secret": {
        was: ["Maak in de app-registratie onder Certificates & secrets een client secret aan en plak de Value (niet de Secret ID) in Beheer, Beveiliging, SSO, Microsoft."],
        now: "Maak in de app-registratie onder Certificates & secrets een client secret aan en plak de Value (niet de Secret ID) onder Microsoft in Beheer → Aanmelden en SSO.",
    },
    "teams_setup.fix.sign_in_with_microsoft_or_set_tenant": {
        was: ["Meld je één keer met Microsoft aan bij Bee Flow, zodat Bee Flow je tenant kent, of vul de Directory (tenant) ID in bij Beheer, Beveiliging, SSO, Microsoft."],
        now: "Meld je één keer met Microsoft aan bij Bee Flow, zodat Bee Flow je tenant kent, of vul de Directory (tenant) ID in onder Microsoft in Beheer → Aanmelden en SSO.",
    },
    "teams_setup.fix.new_client_secret": {
        was: ["Maak onder Certificates & secrets een nieuw client secret aan, plak de Value in Beheer, Beveiliging, SSO, Microsoft en sla op."],
        now: "Maak onder Certificates & secrets een nieuw client secret aan, plak de Value onder Microsoft in Beheer → Aanmelden en SSO en sla op.",
    },
    "teams_setup.fix.configure_app_registration": {
        was: ["Vraag de platformbeheerder de Microsoft-app-registratie in te stellen in Beheer, Beveiliging, SSO, Microsoft."],
        now: "Vraag de platformbeheerder de Microsoft-app-registratie in te stellen in Beheer → Aanmelden en SSO.",
    },
    "teams_setup.guide.step_app": {
        was: ["Registreer de app in Microsoft Entra en vul de client-ID, het client secret en de tenant in bij Beheer, Beveiliging, SSO, Microsoft."],
        now: "Registreer de app in Microsoft Entra en vul de client-ID, het client secret en de tenant in onder Microsoft in Beheer → Aanmelden en SSO.",
    },
    "teams_setup.needs.access": {
        was: ["Toegang tot Vergaderingen. Elk lid heeft die, tenzij je Vergaderingen onder Beheer, Toegang tot bepaalde groepen hebt beperkt."],
        now: "Toegang tot Vergaderingen. Elk lid heeft die, tenzij je Vergaderingen onder Beheer → Toegang tot bepaalde groepen hebt beperkt.",
    },
    "signup.privacy_tune_later": {
        was: ["Je kunt deze instellingen later verfijnen in Instellingen → Organisatie → Privacy Shield."],
        now: "Je kunt deze instellingen later verfijnen in Beheer → Privacy Shield.",
    },
    "signup.privacy_off_desc": {
        was: ["Geen contentfiltering. Je kunt bescherming later inschakelen in de organisatie-instellingen."],
        now: "Geen contentfiltering. Je kunt bescherming later inschakelen in Beheer → Privacy Shield.",
    },
    "knowledge.kbingest_no_n8n_workflows_enabled_for_kb": {
        was: ["Geen n8n-workflows ingeschakeld voor Kennisbank-inname. Schakel ze in bij de instellingen van je organisatie."],
        now: "Geen n8n-workflows ingeschakeld voor Kennisbank-inname. Schakel ze in bij Beheer → Koppelingen → Status van integraties.",
    },
    "datatables.nc_reason_integration_off": {
        was: ["Nextcloud Tables staat uit voor deze organisatie. Een beheerder kan het aanzetten onder Organisatie → Nextcloud."],
        now: "Nextcloud Tables staat uit voor deze organisatie. Een beheerder kan het aanzetten onder Beheer → Nextcloud.",
    },
    "datatables.ss_reason_integration_off": {
        was: ["{source} staat uit voor deze organisatie. Een beheerder kan het aanzetten onder Organisatie → Integraties."],
        now: "{source} staat uit voor deze organisatie. Een beheerder kan het aanzetten onder Beheer → Koppelingen.",
    },
    "admin_subscriptions.access_email_unconfigured": {
        was: ["Service-e-mail is niet ingesteld, dus verificatie kan niet worden afgedwongen: nieuwe accounts worden direct actief aangemaakt totdat je een afzender instelt onder Integraties → E-mail."],
        now: "Service-e-mail is niet ingesteld, dus verificatie kan niet worden afgedwongen: nieuwe accounts worden direct actief aangemaakt totdat je een afzender instelt onder Beheer → Platformdiensten → E-mail.",
    },
    "admin_subscriptions.plans_gallery_banner": {
        was: ["Abonnementen zijn voor klanten van Bee Flow Cloud. Zelfgehoste installaties gebruiken in plaats daarvan Community-, Pro- en Enterprise-licentiesleutels (beheerd in Instellingen → Licentie en gebruik op de server van de klant). Organisatieniveaus (Team / Business / Enterprise) rekenen per actieve gebruiker af; de berichtlimiet voor de hele organisatie schaalt mee met het aantal gebruikers. White-label branding is een functie van de Full-licentiesleutel voor zelfhosting en zit nooit in cloudplannen."],
        now: "Abonnementen zijn voor klanten van Bee Flow Cloud. Zelfgehoste installaties gebruiken in plaats daarvan Community-, Pro- en Enterprise-licentiesleutels (ingesteld onder Beheer → Licentie en functies op de server van de klant). Organisatieniveaus (Team / Business / Enterprise) rekenen per actieve gebruiker af; de berichtlimiet voor de hele organisatie schaalt mee met het aantal gebruikers. White-label branding is een functie van de Full-licentiesleutel voor zelfhosting en zit nooit in cloudplannen.",
    },
    "admin_platform.org_modal_integrations_hint": {
        was: ["Welke integraties deze organisatie mag gebruiken, kies je bij Toegang › Plafond. Een oudere lijst op de organisatie kan die keuze nog beperken."],
        now: "Welke integraties deze organisatie mag gebruiken, kies je bij Beheer → Toegang → Wat de organisatie mag gebruiken. Een oudere lijst op de organisatie kan die keuze nog beperken.",
    },
    "admin_platform.org_modal_integrations_manage": {
        was: ["Kiezen bij Toegang › Plafond"],
        now: "Kiezen bij Beheer → Toegang",
    },
    "admin.server_license.warn_per_org_hidden": {
        was: ["Activeren per organisatie is uitgeschakeld in de organisatie-instellingen zolang er een serverbrede licentie actief is."],
        now: "Activeren per organisatie is uitgeschakeld onder Beheer → Organisatie → Licentie en gebruik zolang er een serverbrede licentie actief is.",
    },
    "admin_security.sso_setup_title": {
        was: ["📋 Installatie-instructies"],
        now: "Installatie-instructies",
    },
    "admin_org.role_modal_group_pages": {
        was: ["📄 Pagina's"],
        now: "Pagina's",
    },
    "admin_org.role_modal_group_admin": {
        was: ["🛡️ Beheerpagina's"],
        now: "Beheerpagina's",
    },
    "admin_org.role_modal_group_actions": {
        was: ["⚡ Acties"],
        now: "Acties",
    },
    "integ.search_web_mode": {
        was: ["🌐 Webmodus"],
        now: "Webmodus",
    },
    "integ.search_web_fast_mode": {
        was: ["⚡ Webmodus snel"],
        now: "Webmodus snel",
    },
    "learn.integrations-org-access.scopes.body": {
        was: ["Het tabblad **Toekenningen** van **Beheerdashboard → Beveiliging en toegang → Toegang** heeft links een balk: bovenaan **Alle leden**, daaronder **Groepen** met het aantal tussen haakjes. Zonder groepen staat er *\"Nog geen groepen. Maak groepen aan onder Gebruikers & groepen om mogelijkheden per team te verlenen.\"*\n\nKies een bereik, zet een integratie aan, klaar: het slaat zichzelf na ongeveer een halve seconde op en de kop toont **\"Opgeslagen\"**.\n\nTwee regels bepalen alles wat volgt.\n\n- **Machtigingen stapelen.** Iemand heeft een mogelijkheid als ze is verleend aan Alle leden **of** aan een groep waartoe hij of zij behoort. Het groepspaneel zegt het in zijn kop: *machtigingen komen bovenop Alle leden*.\n- **Machtigingen trekken nooit af.** Er is geen \"uit\"-schakelaar per groep. In een groep staat alles wat al aan iedereen is gegeven aangevinkt, grijs en gelabeld **\"Verleend aan alle leden\"**."],
        now: "Het tabblad **Toekenningen** van **Beheerdashboard → Beveiliging en toegang → Toegang** heeft links een balk: bovenaan **Alle leden**, daaronder **Groepen** met het aantal tussen haakjes. Zonder groepen staat er *\"Nog geen groepen. Maak groepen aan onder Beheer → Mensen → Groepen om mogelijkheden per team toe te kennen.\"*\n\nKies een bereik, zet een integratie aan, klaar: het slaat zichzelf na ongeveer een halve seconde op en de kop toont **\"Opgeslagen\"**.\n\nTwee regels bepalen alles wat volgt.\n\n- **Machtigingen stapelen.** Iemand heeft een mogelijkheid als ze is verleend aan Alle leden **of** aan een groep waartoe hij of zij behoort. Het groepspaneel zegt het in zijn kop: *machtigingen komen bovenop Alle leden*.\n- **Machtigingen trekken nooit af.** Er is geen \"uit\"-schakelaar per groep. In een groep staat alles wat al aan iedereen is gegeven aangevinkt, grijs en gelabeld **\"Verleend aan alle leden\"**.",
    },
    "learn.admin-governance.checklist.feedback": {
        was: ["Eerst beleid, want de shield controleert alleen wat wordt verstuurd nadat hij is opgeslagen. Dan de groep — het paneel Toekenningen zegt dat zelf als er geen zijn: “Nog geen groepen. Maak groepen onder Gebruikers & groepen om mogelijkheden per team toe te kennen.” Ken toe aan de groep, nodig daarna uit, zodat niemand zijn eerste uur in een half afgebouwde werkruimte doorbrengt. Controle is een apart bezoek, een week later."],
        now: "Eerst beleid, want de shield controleert alleen wat wordt verstuurd nadat hij is opgeslagen. Dan de groep — het paneel Toekenningen zegt dat zelf als er geen zijn: “Nog geen groepen. Maak groepen aan onder Beheer → Mensen → Groepen om mogelijkheden per team toe te kennen.” Ken toe aan de groep, nodig daarna uit, zodat niemand zijn eerste uur in een half afgebouwde werkruimte doorbrengt. Controle is een apart bezoek, een week later.",
    },
});

/**
 * The mutation itself, on a copy of the 'nl' blob. Pure, so the store's mutator may run it more than once.
 * @param {Record<string, string>} merged
 */
function applyNl(merged) {
    let reworded = 0;
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        // Missing -> write the current text; still the old shipped text ->
        // replace; anything else is the workspace's own wording and stays.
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
        console.log(`[Migration] update-nl-admin-places-2026-12 applied (${reworded} reworded)`);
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
