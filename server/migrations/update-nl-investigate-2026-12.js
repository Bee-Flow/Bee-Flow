#!/usr/bin/env node
// @typecheck strict
/**
 * The Swarm chat tier is now called Investigate (Dutch: Uitzoeken), Dec 2026: the tier name, its line in the
 * picker, its note in the model setup and the beta upgrade blurb get the new Dutch.
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch (`was`), or has no Dutch for
 * the key, so an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js),
 * after the catalogues whose Dutch it rewords. Manual:
 *   node server/migrations/update-nl-investigate-2026-12.js
 */

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    'tier.swarm': {
        was: ['Swarm'],
        now: 'Uitzoeken',
    },
    'chat_state.tier_desc_swarm': {
        was: ['Meerdere Bees zoeken tegelijk uit en voegen hun antwoorden samen', 'Parallelle agents, samengevat antwoord'],
        now: 'Zoekt iets uit in meerdere bronnen en schrijft een antwoord met bronvermelding',
    },
    'ai_model_setup.claude_rec_note_swarm': {
        was: ['De diepgang per agent regelt de swarm zelf.'],
        now: 'Gebruikt voor het plan, elke onderzoeksstap en het eindantwoord.',
    },
    'settings.beta_upgrade_blurb': {
        was: ['Bètafuncties zoals spraakchat en swarm-agents zitten in het Enterprise-pakket.'],
        now: 'Bètafuncties zoals spraakchat en Uitzoeken horen bij het Enterprise-abonnement.',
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
        console.log(`[Migration] update-nl-investigate-2026-12 applied (${reworded} reworded)`);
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
