#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the admin clarity round (Nov 2026), for English that changed:
 *   - Microsoft 365 group sync: the switch that removed people from synced
 *     groups was called "Destructive sync" and said it deleted groups. It now
 *     says what it does (people leave the matching Bee Flow group, the group
 *     stays) and that a sync which would remove many people at once waits for
 *     the admin's confirmation.
 *   - Compliance, GDPR Art. 32 encryption at rest: new organisations start on
 *     Managed; the description said the default was Off.
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch
 * (`was`, every variant an earlier catalogue shipped), so an admin's own
 * wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js),
 * after the catalogues whose Dutch it rewords. Manual:
 *   node server/migrations/update-nl-admin-clarity-2026-11.js
 */

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    "azure.sync_destructive": {
        was: ["Destructieve synchronisatie"],
        now: "Mensen uit Bee Flow-groepen halen als ze de groep in Microsoft 365 verlaten",
    },
    "azure.sync_destructive_desc": {
        was: ["Verwijder groepen en groepslidmaatschappen uit Bee Flow wanneer ze in Entra ID niet meer zijn toegewezen.", "Verwijder groepen en groepslidmaatschappen uit BeeFlow wanneer ze in Azure AD niet meer zijn toegewezen."],
        now: "Wie niet meer in een groep zit die aan de Bee Flow-app is toegewezen, verlaat de bijbehorende Bee Flow-groep en verliest wat die groep gaf. De groep zelf blijft bestaan.",
    },
    "azure.sync_destructive_warning": {
        was: ["Hiermee worden gebruikers uit Bee Flow-groepen gehaald en worden gesynchroniseerde groepen verwijderd die niet meer aan de enterprise-app zijn toegewezen.", "Waarschuwing: hiermee worden gebruikers uit BeeFlow-groepen verwijderd en worden met Azure gesynchroniseerde groepen verwijderd die niet meer aan de enterprise-app zijn toegewezen."],
        now: "Mensen worden alleen verwijderd als Microsoft volledig heeft geantwoord. Zou één synchronisatie veel mensen tegelijk uit hun groepen halen, dan wordt niets verwijderd tot je dat bevestigt.",
    },
    "compliance.checks.gdpr_art32_ear.desc": {
        was: ["Art. 32 AVG vraagt om passende technische maatregelen. Bee-Flow versleutelt de inhoud van berichten in opslag met AES-256-GCM-envelopversleuteling als het versleutelingsniveau van de organisatie op Managed of Zero-knowledge staat, met sleutelmateriaal uit MASTER_ENCRYPTION_KEY en SESSION_SECRET. Op het standaardniveau, Off, wordt de inhoud van berichten onversleuteld opgeslagen."],
        now: "Art. 32 AVG vraagt om passende technische maatregelen. Bee-Flow versleutelt de inhoud van berichten in opslag met AES-256-GCM-envelopversleuteling als het versleutelingsniveau van de organisatie op Managed of Zero-knowledge staat, met sleutelmateriaal uit MASTER_ENCRYPTION_KEY en SESSION_SECRET. Nieuwe organisaties beginnen op Managed, tenzij de serverbeheerder een andere standaard heeft ingesteld. Een organisatie die nog op Off staat, slaat de inhoud van berichten onversleuteld op.",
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
        console.log(`[Migration] update-nl-admin-clarity-2026-11 applied (${reworded} reworded)`);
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
