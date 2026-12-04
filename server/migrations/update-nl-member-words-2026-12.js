#!/usr/bin/env node
// @typecheck strict
/**
 * One voice, one word per concept, Dutch (Dec 2026), from the member walk-through:
 *   - memory: "Dingen onthouden" is the action, "Geheugen" the place, "herinneringen" the items;
 *   - what Bee reads for a project: "Bronbestanden", not "Naslag" / "Referentie";
 *   - the planning row "Belasting" is "Werkdruk";
 *   - Office files by their program (Word, Excel, PowerPoint) in the + menu, as in Documenten;
 *   - "notitieboek", not "notitieblok" or "notebook";
 *   - one edit verb: "Namen wijzigen", "Wachtwoord wijzigen";
 *   - the answer line says "Automatisch → Snel", the picker says in a sentence what Flow, Swarm and Schrijven do;
 *   - relative times and the agent empty states read as Dutch, once.
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch (`was`), or has no Dutch for
 * the key, so an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js),
 * after the catalogues whose Dutch it rewords. Manual:
 *   node server/migrations/update-nl-member-words-2026-12.js
 */

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    "project_flow.knows.memory": {
        was: ["Feiten onthouden"],
        now: "Dingen onthouden",
    },
    "project_work.knowledge.memory_switch": {
        was: ["Feiten onthouden"],
        now: "Dingen onthouden",
    },
    "project_work.library.reference_title": {
        was: ["Naslag voor Bee"],
        now: "Bronbestanden voor Bee",
    },
    "project_work.library.reference_add": {
        was: ["Naslag toevoegen"],
        now: "Bronbestand toevoegen",
    },
    "project_work.library.add_reference": {
        was: ["Naslagbestand toevoegen"],
        now: "Bronbestand toevoegen",
    },
    "project_work.library.files_empty_editor": {
        was: ["Sleep bestanden hierheen of gebruik Naslag toevoegen."],
        now: "Sleep bestanden hierheen of gebruik Bronbestand toevoegen.",
    },
    "project_work.knowledge.add_files": {
        was: ["Referentiebestanden uploaden"],
        now: "Bronbestanden uploaden",
    },
    "project_work.knowledge.files_empty": {
        was: ["Nog geen referentiebestanden."],
        now: "Nog geen bronbestanden.",
    },
    "documents_library.reference.empty": {
        was: ["Nog geen naslagbestanden."],
        now: "Nog geen bronbestanden.",
    },
    "documents_library.reference.title": {
        was: ["Naslagbestanden"],
        now: "Bronbestanden",
    },
    "documents_library.reference.title_count": {
        was: ["Naslagbestanden ({count})"],
        now: "Bronbestanden ({count})",
    },
    "documents_library.reference.upload": {
        was: ["Naslagbestanden uploaden"],
        now: "Bronbestanden uploaden",
    },
    "project_frame.knows.files_one": {
        was: ["1 naslagbestand"],
        now: "1 bronbestand",
    },
    "project_frame.knows.files_other": {
        was: ["{count} naslagbestanden"],
        now: "{count} bronbestanden",
    },
    "project_flow.delete.goes": {
        was: ["Dit verdwijnt voor iedereen: de teamchats, de taken met hun opmerkingen, de naslagbestanden en wat Bee over dit project onthoudt."],
        now: "Dit verdwijnt voor iedereen: de teamchats, de taken met hun opmerkingen, de bronbestanden en wat Bee over dit project onthoudt.",
    },
    "project_flow.delete.stays": {
        was: ["Documenten, notebooks, vergaderingen en privéchats blijven bij de mensen die ze hebben gemaakt. Chats die met het project zijn gedeeld, moeten eerst privé worden gemaakt."],
        now: "Documenten, notitieboeken, vergaderingen en privéchats blijven bij de mensen die ze hebben gemaakt. Chats die met het project zijn gedeeld, moeten eerst privé worden gemaakt.",
    },
    "project_work.library.documents_desc": {
        was: ["Waar jullie samen aan werken: documenten, notebooks en spreadsheets. Iedereen in het project kan ze openen."],
        now: "Waar jullie samen aan werken: documenten, notitieboeken en rekenbladen. Iedereen in het project kan ze openen.",
    },
    "project_tasks.load_label": {
        was: ["Belasting"],
        now: "Werkdruk",
    },
    "chat_state.create_document": {
        was: ["Document"],
        now: "Word",
    },
    "chat_state.create_spreadsheet": {
        was: ["Spreadsheet"],
        now: "Excel",
    },
    "chat_state.create_presentation": {
        was: ["Presentatie"],
        now: "PowerPoint",
    },
    "project_home.icon.notes": {
        was: ["Notitieblok"],
        now: "Notitieboek",
    },
    "find.filter.notebooks": {
        was: ["Notebooks filteren"],
        now: "Notitieboeken filteren",
    },
    "meeting_notes.legend_fix": {
        was: ["Namen corrigeren"],
        now: "Namen wijzigen",
    },
    "changepw.update": {
        was: ["Wachtwoord bijwerken"],
        now: "Wachtwoord wijzigen",
    },
    "chat.msg.auto_picked": {
        was: [],
        now: "Automatisch → {tier}",
    },
    "mfa.turn_off": {
        was: [],
        now: "Tweestapsverificatie uitschakelen",
    },
    "chat_state.tier_desc_standard": {
        was: ["Orkestratie in meerdere stappen"],
        now: "Werkt een lastige vraag in meerdere stappen uit",
    },
    "chat_state.tier_desc_swarm": {
        was: ["Parallelle agents, samengevat antwoord"],
        now: "Meerdere Bees zoeken tegelijk uit en voegen hun antwoorden samen",
    },
    "chat_state.tier_desc_writer": {
        was: ["Lange teksten"],
        now: "Lange teksten, zoals rapporten, brieven en artikelen",
    },
    "chat_state.depth_heading": {
        was: [],
        now: "Hoe Bee denkt",
    },
    "agents_page.empty_message": {
        was: ["Een agent is een kant-en-klare hulp voor één soort werk. Hij antwoordt in de woorden van je organisatie, met de kennis en tools die hij kreeg."],
        now: "Er zijn hier nog geen agents.",
    },
    "agents_page.skills_empty": {
        was: ["Nog geen vaardigheden. Een vaardigheid is een set instructies die Bee kan hergebruiken; agents en chats gebruiken ze als ze passen."],
        now: "Nog geen vaardigheden.",
    },
});

/**
 * The mutation itself, on a copy of the 'nl' blob. Pure, so the store's mutator may run it more than once.
 * @param {Record<string, string>} merged
 */
function applyNl(merged) {
    let reworded = 0;
    for (const [key, { was, now }] of Object.entries(NL_REWORDED)) {
        // Missing -> write the current text; still the old shipped text -> replace; anything else is the
        // workspace's own wording and stays.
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
        console.log(`[Migration] update-nl-member-words-2026-12 applied (${reworded} reworded)`);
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
