#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for copy that named settings pages the redesign renamed (Nov 2026).
 * The pages kept their addresses; the names changed:
 *   - Security is part of Account ("Sign-in and security"), and the MCP tokens
 *     sit behind Account › Advanced;
 *   - Preferences is Account; the voice profile is in Memory;
 *   - the Learning Center is Learn, opened from Help.
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch
 * (`was`), or has no Dutch for the key, so an admin's own wording stays.
 * Idempotent. Auto-runs from server boot (boot/bootMigrations.js), after the
 * catalogues whose Dutch it rewords. Manual:
 *   node server/migrations/update-nl-settings-places-2026-11.js
 */

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    "admin_connections.mcp_connect_org_desc": {
        was: ["Elk lid maakt een eigen token aan bij Instellingen › Beveiliging › MCP-tokens en zet die op de plek van <token>."],
        now: "Elk lid maakt een eigen token aan bij Instellingen › Account › Geavanceerd › MCP-tokens en zet die op de plek van <token>.",
    },
    "tour.preferences.body": {
        was: ["Stel je standaardwaarden in — taal, model en meer — bij Voorkeuren."],
        now: "Stel je foto, je taal en je manier van inloggen in bij Instellingen → Account.",
    },
    "tour.done.body": {
        was: ["Dat was de basis — en het telt meteen als je eerste les. Ga verder in Instellingen → Learning Center: korte, praktische cursussen met badges en certificaten."],
        now: "Dat was de basis — en het telt meteen als je eerste les. Ga verder via Help → Leren: korte, praktische cursussen met badges en certificaten.",
    },
    "integ.transcription_colleagues_record_a_personal_voice": {
        was: ["Collega's nemen een persoonlijk stemprofiel op via Instellingen → Voorkeuren (alleen zij zelf kunnen dat), waarna hun echte naam automatisch bij hun beurten komt te staan. pyannoteAI kan niet in één taak transcriberen en identificeren, dus er wordt een"],
        now: "Collega's nemen een persoonlijk stemprofiel op via Instellingen → Geheugen (alleen zij zelf kunnen dat), waarna hun echte naam automatisch bij hun beurten komt te staan. pyannoteAI kan niet in één taak transcriberen en identificeren, dus er wordt een",
    },
});

/**
 * Wording this branch carried for a few days and never released: the Memory section was called "Bee en privacy".
 * A workspace that ran the earlier version of this file (a test stack) has it stored; these bring it back. Replaced
 * only where the stored text is exactly that wording: a missing key is the catalogues' to fill.
 * @type {Readonly<Record<string, { was: string[], now: string }>>}
 */
const NL_NEVER_RELEASED = Object.freeze({
    "knowledge.memory_err_sensitive": {
        was: ["Dit gaat over een gevoelig onderwerp. Zet gevoelige onderwerpen aan in Instellingen → Bee en privacy om het te bewaren, als je organisatie dat toestaat."],
        now: "Dit gaat over een gevoelig onderwerp. Zet gevoelige onderwerpen aan in Instellingen → Geheugen om het te bewaren, als je organisatie dat toestaat.",
    },
    "integ.transcription_colleagues_record_a_personal_voice": {
        was: ["Collega's nemen een persoonlijk stemprofiel op via Instellingen → Bee en privacy (alleen zij zelf kunnen dat), waarna hun echte naam automatisch bij hun beurten komt te staan. pyannoteAI kan niet in één taak transcriberen en identificeren, dus er wordt een"],
        now: "Collega's nemen een persoonlijk stemprofiel op via Instellingen → Geheugen (alleen zij zelf kunnen dat), waarna hun echte naam automatisch bij hun beurten komt te staan. pyannoteAI kan niet in één taak transcriberen en identificeren, dus er wordt een",
    },
    "member_settings.bee_privacy": { was: ["Bee en privacy"], now: "Geheugen" },
    "member_settings.bee_privacy_intro": {
        was: ["Wat Bee over je onthoudt, en wanneer Bee meedoet."],
        now: "Wat Bee over je onthoudt en in latere chats gebruikt. Eronder: Bee in teamchats, je stemprofiel en verborgen gegevens.",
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
    for (const [key, { was, now }] of Object.entries(NL_NEVER_RELEASED)) {
        if (was.includes(merged[key])) { merged[key] = now; reworded++; }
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
        console.log(`[Migration] update-nl-settings-places-2026-11 applied (${reworded} reworded)`);
    }
    return { reworded };
}

module.exports = { up, applyNl, NL_REWORDED, NL_NEVER_RELEASED };

if (require.main === module) {
    up().then(() => process.exit(0)).catch((e) => {
        console.error('Migration failed:', e);
        process.exit(1);
    });
}
