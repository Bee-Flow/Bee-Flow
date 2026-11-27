#!/usr/bin/env node
// @typecheck strict
/**
 * One Dutch word for meetings (Nov 2026). The place is "Vergaderingen", one
 * item a "vergadernotitie", and a meeting itself a "vergadering": the Dutch
 * screens used four names for the same thing (Vergadernotities, Vergaderingen,
 * meeting(s), transcriptie). Reworded in the meeting library, the project's
 * Meetings tab and Tasks, and Studio's meeting entries. The empty library now
 * also names Microsoft Teams as a source.
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch
 * (`was`), or has none, so an organisation's own wording stays. Idempotent.
 * Auto-runs from server boot (boot/bootMigrations.js). Manual:
 *   node server/migrations/update-nl-meetings-glossary-2026-11.js
 */

/** @type {Readonly<Record<string, string>>} */
const NL_TRANSLATIONS = Object.freeze({});

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    "meetings.capture_title": {
        was: ["Nieuwe transcriptie"],
        now: "Nieuwe vergadering",
    },
    "meetings.empty_desc": {
        was: ["Neem live op, upload een bestand of koppel Nextcloud Talk of Google Meet om je gespreksopnames automatisch te importeren."],
        now: "Neem live op, upload een bestand, of koppel Microsoft Teams, Google Meet of Nextcloud Talk om opgenomen vergaderingen automatisch te importeren.",
    },
    "meetings.empty_title": {
        was: ["Nog geen meetings"],
        now: "Nog geen vergaderingen",
    },
    "meetings.search_label": {
        was: ["Meetings zoeken"],
        now: "Vergaderingen zoeken",
    },
    "meetings.title": {
        was: ["Vergadernotities"],
        now: "Vergaderingen",
    },
    "meetings.untitled": {
        was: ["Naamloze meeting"],
        now: "Naamloze vergadering",
    },
    "meetings.upcoming_loading": {
        was: ["Meetings laden…"],
        now: "Vergaderingen laden…",
    },
    "project_content.meeting_file_failed": {
        was: ["De meeting is opgeslagen, maar kon niet aan dit project worden toegevoegd."],
        now: "De vergadering is opgeslagen, maar kon niet aan dit project worden toegevoegd.",
    },
    "project_content.meeting_filed": {
        was: ["Je meeting is aan dit project toegevoegd."],
        now: "Je vergadering is aan dit project toegevoegd.",
    },
    "project_content.meeting_filing": {
        was: ["De meeting wordt aan dit project toegevoegd…"],
        now: "De vergadering wordt aan dit project toegevoegd…",
    },
    "project_content.meeting_loading": {
        was: ["De meeting wordt geopend…"],
        now: "De vergadering wordt geopend…",
    },
    "project_content.meeting_remove_desc": {
        was: ["“{name}” blijft bij degene die de meeting heeft opgenomen. Leden van dit project zien deze meeting niet meer."],
        now: "“{name}” blijft bij degene die de vergadering heeft opgenomen. Leden van dit project zien deze vergadering niet meer.",
    },
    "project_content.meeting_remove_title": {
        was: ["Deze meeting uit het project halen?"],
        now: "Deze vergadering uit het project halen?",
    },
    "project_content.meeting_transcribing": {
        was: ["Je opname wordt getranscribeerd. De meeting verschijnt hier zodra die klaar is; je kunt intussen gewoon verder werken."],
        now: "Je opname wordt getranscribeerd. De vergadering verschijnt hier zodra die klaar is; je kunt intussen gewoon verder werken.",
    },
    "project_content.meeting_untitled": {
        was: ["Naamloze meeting"],
        now: "Naamloze vergadering",
    },
    "project_content.meetings_add_existing": {
        was: ["Bestaande meeting toevoegen"],
        now: "Bestaande vergadering toevoegen",
    },
    "project_content.meetings_empty_desc": {
        was: ["Neem een meeting op of upload er een, dan komen het transcript, de samenvatting en de actiepunten hier terecht. Elk lid kan ze lezen; alleen wie een meeting heeft opgenomen, kan die wijzigen."],
        now: "Neem een vergadering op of upload er een, dan komen het transcript, de samenvatting en de actiepunten hier terecht. Elk lid kan ze lezen; alleen wie een vergadering heeft opgenomen, kan die wijzigen.",
    },
    "project_content.meetings_empty_title": {
        was: ["Nog geen meetings"],
        now: "Nog geen vergaderingen",
    },
    "project_content.meetings_error": {
        was: ["De meetings van dit project konden niet worden geladen."],
        now: "De vergaderingen van dit project konden niet worden geladen.",
    },
    "project_content.meetings_picker_desc": {
        was: ["Kies uit de meetings die je hebt opgenomen. Leden kunnen de notities lezen; alleen jij kunt ze wijzigen."],
        now: "Kies uit de vergaderingen die je hebt opgenomen. Leden kunnen de notities lezen; alleen jij kunt ze wijzigen.",
    },
    "project_content.meetings_picker_empty": {
        was: ["Je hebt nog geen meetings opgenomen."],
        now: "Je hebt nog geen vergaderingen opgenomen.",
    },
    "project_content.meetings_picker_error": {
        was: ["Je meetings konden niet worden geladen."],
        now: "Je vergaderingen konden niet worden geladen.",
    },
    "project_content.meetings_picker_title": {
        was: ["Een meeting toevoegen"],
        now: "Een vergadering toevoegen",
    },
    "project_content.meetings_search": {
        was: ["Meetings zoeken"],
        now: "Vergaderingen zoeken",
    },
    "project_content.meetings_viewer_note": {
        was: ["Je kunt de meetingnotities in dit project lezen. Vraag de eigenaar om bewerkrechten om meetings toe te voegen."],
        now: "Je kunt de vergadernotities in dit project lezen. Vraag de eigenaar om bewerkrechten om vergaderingen toe te voegen.",
    },
    "project_content.open_saved_meeting": {
        was: ["Opgeslagen meeting openen"],
        now: "Opgeslagen vergadering openen",
    },
    "project_tasks.add_link": {
        was: ["Koppel een document, notitieboek, meeting of chat"],
        now: "Koppel een document, notitieboek, vergadering of chat",
    },
    "project_tasks.empty_desc": {
        was: ["Schrijf op wat er moet gebeuren, geef het aan iemand en koppel de documenten, notitieboeken en chats waar het over gaat. Of maak taken van de actiepunten van een meeting."],
        now: "Schrijf op wat er moet gebeuren, geef het aan iemand en koppel de documenten, notitieboeken en chats waar het over gaat. Of maak taken van de actiepunten van een vergadering.",
    },
    "project_tasks.empty_hint": {
        was: ["Schrijf op wat er moet gebeuren, of maak taken van de actiepunten van een meeting."],
        now: "Schrijf op wat er moet gebeuren, of maak taken van de actiepunten van een vergadering.",
    },
    "project_tasks.from_meeting": {
        was: ["Uit de meeting \"{title}\"."],
        now: "Uit de vergadering \"{title}\".",
    },
    "project_tasks.from_meeting_at": {
        was: ["Uit de meeting \"{title}\", bij {at}."],
        now: "Uit de vergadering \"{title}\", bij {at}.",
    },
    "project_tasks.from_meeting_button": {
        was: ["Uit een meeting"],
        now: "Uit een vergadering",
    },
    "project_tasks.from_meeting_for": {
        was: ["In de meeting was dit voor: {name}."],
        now: "In de vergadering was dit voor: {name}.",
    },
    "project_tasks.from_meeting_title": {
        was: ["Taken uit de meeting"],
        now: "Taken uit de vergadering",
    },
    "project_tasks.link_meetings": {
        was: ["Meetings"],
        now: "Vergaderingen",
    },
    "project_tasks.loading_meetings": {
        was: ["Meetings laden…"],
        now: "Vergaderingen laden…",
    },
    "project_tasks.meeting": {
        was: ["Meeting"],
        now: "Vergadering",
    },
    "project_tasks.no_action_items": {
        was: ["Deze meeting heeft geen actiepunten."],
        now: "Deze vergadering heeft geen actiepunten.",
    },
    "project_tasks.no_meetings": {
        was: ["Nog geen meetings in dit project. Neem er een op of upload er een op het tabblad Meetings."],
        now: "Nog geen vergaderingen in dit project. Neem er een op of upload er een op het tabblad Vergaderingen.",
    },
    "project_tasks.pick_meeting": {
        was: ["Kies een meeting"],
        now: "Kies een vergadering",
    },
    "project_tasks.review_hint": {
        was: ["Vink de punten aan die een taak moeten worden. Elke taak verwijst terug naar de meeting."],
        now: "Vink de punten aan die een taak moeten worden. Elke taak verwijst terug naar de vergadering.",
    },
    "project_tasks.suggestions_failed": {
        was: ["De actiepunten van deze meeting konden niet worden gelezen."],
        now: "De actiepunten van deze vergadering konden niet worden gelezen.",
    },
    "studio.new.meeting": {
        was: ["Een meeting opnemen of uploaden"],
        now: "Een vergadering opnemen of uploaden",
    },
    "studio.tab.meeting_notes": {
        was: ["Vergadernotities"],
        now: "Vergaderingen",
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
    return { merged, added: 0, reworded };
}

async function up() {
    const languageStore = require('../stores/languageStore');
    let reworded = 0;
    await languageStore.mutateGUITranslations('nl', (/** @type {Record<string, string>} */ current) => {
        const result = applyNl(current);
        reworded = result.reworded;
        return result.merged;
    });
    if (reworded > 0) console.log(`[Migration] update-nl-meetings-glossary-2026-11 applied (${reworded} reworded)`);
    return { added: 0, reworded };
}

module.exports = { up, applyNl, NL_TRANSLATIONS, NL_REWORDED };

if (require.main === module) {
    up().then(() => process.exit(0)).catch((e) => {
        console.error('Migration failed:', e);
        process.exit(1);
    });
}
