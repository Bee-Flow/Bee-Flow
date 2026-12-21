// @typecheck strict
// Update the original Dutch wording of the Studio test controls and server library settings.
const previous = {
    "admin_nav.modules_desc": "Optionele modules voor deze server, en de marktplaats om er meer toe te voegen.",
    "studio_libraries.vendor_off": "Uit: een build die haar importeert wordt geweigerd.",
    "studio_libraries.vendor_on": "Aan: appcode mag haar importeren.",
    "studio_libraries.vendors_title": "Bibliotheken voor appcode",
    "studio_packages.description": "Beheer app-imports voor alle organisaties op deze server. Beoordeel en test een geïnstalleerde versie voordat je die toestaat. Na intrekken zijn nieuwe builds en herstel geblokkeerd. Gepubliceerde apps behouden hun opgeslagen code.",
    "studio_tests.field_intent": "Wat hij beschermt",
    "studio_tests.confirm_hint": "Zeg in één zin wat deze test beschermt. Tot je dat doet, telt hij niet als dekking.",
    "studio_tests.confirm_read_hint": "Lees de zin en bevestig hem: tot dan telt deze test niet mee voor de dekking.",
    "studio_tests.summary": "{passed} van {total} slagen",
    "studio_tests.summary_none_ran": "Nog niet gedraaid",
    "studio_tests.coverage_line": "{covered} van {total} acties gedekt door een bevestigde test",
    "studio_tests.revision": "Revisie {n}",
    "studio_tests.last_run": "Laatste run",
    "studio_tests.last_run_at": "Laatst gedraaid {when}",
    "studio_tests.never_run": "Nog niet gedraaid",
    "studio_tests.open_run": "De run openen",
    "studio_tests.run": "Draaien",
    "studio_tests.run_all": "Alles draaien",
    "studio_tests.run_all_passed": "Alle tests slagen ({total}).",
    "studio_tests.run_all_result": "{passed} van {total} tests slagen.",
    "studio_tests.running_all": "De tests draaien…",
    "studio_tests.run_failed": "De tests konden niet worden gedraaid.",
    "studio_tests.run_owner_only": "De eigenaar van de app draait de tests: een run gebruikt de koppelingen van de eigenaar.",
    "studio_tests.run_of_broken_test": "De test “{name}” kwam bij deze run niet aan zijn controles toe.",
    "studio_tests.run_of_failed_test": "De test “{name}” faalde bij deze run: de run zelf kan goed eindigen, maar wat de test verwacht, klopte niet.",
    "studio_tests.run_of_test_rerun": "Draai de test opnieuw om te zien welke controle faalde.",
    "studio_tests.golive_run": "Alle tests draaien",
    "studio_tests.check_tests_error": "Een test kon niet draaien",
    "studio_tests.no_actions": "Deze app heeft nog geen acties. Voeg eerst een actie toe; een test draait er een.",
    "studio_tests.delete_confirm": "Deze test en zijn geschiedenis verwijderen?",
};

/**
 * @param {Record<string, string>} translations
 * @param {Record<string, string>} bundled
 */
function rewordStudioControls(translations, bundled) {
    const next = { ...translations };
    for (const [key, shipped] of Object.entries(previous)) {
        if (next[key] === shipped && bundled[key]) next[key] = bundled[key];
    }
    return next;
}

async function up() {
    const { translations } = require('../i18n/defaults/nl').loadNamespaceFiles();
    await require('../stores/languageStore').mutateGUITranslations('nl', current => rewordStudioControls(current, translations));
}

module.exports = { up, rewordStudioControls };
