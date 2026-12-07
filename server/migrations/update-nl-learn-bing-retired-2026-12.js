#!/usr/bin/env node
// @typecheck strict
/**
 * Dutch for the AI configuration lesson after the Bing search provider was removed (Dec 2026,
 * migrations/bing-search-retired-2026-12.js): the Search & retrieval dropdown offers Zelfgehost, Alleen cloud and
 * Uitgeschakeld, and a Bing key is no longer a search backend.
 *
 * The keys' Dutch shipped in data/learn-content-2026-10-nl.json; the engines text was reworded by
 * update-nl-admin-dashboard-2026-11 and update-nl-learn-admin-places-2026-12. The `learn` namespace has no
 * namespace file.
 *
 * NL_REWORDED: replaced only while a workspace still has the OLD shipped Dutch (`was`), or has no Dutch for
 * the key, so an admin's own wording stays. Idempotent. Auto-runs from server boot (boot/bootMigrations.js),
 * after update-nl-docs-site-2026-12. Manual:
 *   node server/migrations/update-nl-learn-bing-retired-2026-12.js
 */

/** @type {Readonly<Record<string, { was: string[], now: string }>>} */
const NL_REWORDED = Object.freeze({
    "learn.admin-ai-configuration.engines.body": {
        was: [
            "Nog twee rijen zijn alleen van de operator: **Zoeken en ophalen** onder AI-configuratie, en **Transcriptie** onder **Beheer → Platformdiensten**.\n\n**Transcriptie › Actieve provider** — *\"Kies welke engine wordt gebruikt wanneer je audio transcribeert in Vergadernotities.\"* De opties zijn **Voxtral**, **Azure Speech**, **WhisperX** (zelfgehost), **Scaleway** (EU Whisper large-v3 met een lokale diarizer), **pyannoteAI** (de beste diarisatie, en wat stemprofielen nodig hebben) en de lokale CPU-Whisper. Eén engine bedient de hele werkruimte; niemand kiest per upload.\n\n**Zoeken en ophalen** — een keuzelijst voor de webzoekprovider met **Uitgeschakeld**, **Azure Bing Search**, **Alleen cloud (Serper + provider-API's)** en **Zelfgehost (Agent Search + Serper)**, plus **URL van Agent Search-service** en **Standaardopties voor Agent Search**.",
            "Nog twee rijen zijn alleen van de operator: **Zoeken en ophalen** onder AI-configuratie, en **Transcriptie** onder **Beheerdashboard → Hele server → Platformdiensten**.\n\n**Transcriptie › Actieve provider** — *\"Kies welke engine wordt gebruikt wanneer je audio transcribeert in Vergadernotities.\"* De opties zijn **Voxtral**, **Azure Speech**, **WhisperX** (zelfgehost), **Scaleway** (EU Whisper large-v3 met een lokale diarizer), **pyannoteAI** (de beste diarisatie, en wat stemprofielen nodig hebben) en de lokale CPU-Whisper. Eén engine bedient de hele werkruimte; niemand kiest per upload.\n\n**Zoeken en ophalen** — een keuzelijst voor de webzoekprovider met **Uitgeschakeld**, **Azure Bing Search**, **Alleen cloud (Serper + provider-API's)** en **Zelfgehost (Agent Search + Serper)**, plus **URL van Agent Search-service** en **Standaardopties voor Agent Search**.",
            "**Beheer → Integraties** (alleen operator) heeft eigen onderdelen, waaronder **Zoeken** en **Transcriptie**.\n\n**Transcriptie › Actieve provider** — *\"Kies welke engine wordt gebruikt wanneer je audio transcribeert in Vergadernotities.\"* De opties zijn **Voxtral**, **Azure Speech**, **WhisperX** (zelfgehost), **Scaleway** (EU Whisper large-v3 met een lokale diarizer), **pyannoteAI** (de beste diarisatie, en wat stemprofielen nodig hebben) en de lokale CPU-Whisper. Eén engine bedient de hele werkruimte; niemand kiest per upload.\n\n**Zoeken** — een keuzelijst voor de provider met **Uitgeschakeld**, **Azure Bing Search**, **Alleen cloud (Serper + provider-API's)** en **Zelfgehost (Agent Search + Serper)**, plus **URL van Agent Search-service** en **Standaardopties voor Agent Search**.",
        ],
        now: "Nog twee rijen zijn alleen van de operator: **Zoeken en ophalen** onder AI-configuratie, en **Transcriptie** onder **Beheer → Platformdiensten**.\n\n**Transcriptie › Actieve provider** — *\"Kies welke engine wordt gebruikt wanneer je audio transcribeert in Vergadernotities.\"* De opties zijn **Voxtral**, **Azure Speech**, **WhisperX** (zelfgehost), **Scaleway** (EU Whisper large-v3 met een lokale diarizer), **pyannoteAI** (de beste diarisatie, en wat stemprofielen nodig hebben) en de lokale CPU-Whisper. Eén engine bedient de hele werkruimte; niemand kiest per upload.\n\n**Zoeken en ophalen** — een keuzelijst voor de webzoekprovider met **Zelfgehost (Agent Search + Serper)**, **Alleen cloud (Serper + provider-API's)** en **Uitgeschakeld**, plus **URL van Agent Search-service** en **Standaardopties voor Agent Search**.",
    },
    "learn.admin-ai-configuration.fails.body": {
        was: [
            "**Een laag zonder model** faalt luid en nuttig. Vraag om Swarm terwijl er niets is toegewezen en het antwoord is *\"Er is geen model geconfigureerd voor de laag Swarm. Vraag een beheerder er een in te stellen bij Chatmodellagen › Swarm (Direct).\"*\n\n**Een ontbrekende zoekbackend faalt stilletjes.** Webzoeken verschijnt alleen als de provider niet Uitgeschakeld is, er een bruikbare backend bestaat (een Agent Search-URL, een Serper-sleutel of een Bing-sleutel), de integraties van de organisatie agent-search bevatten, de agent externe tools niet heeft uitgeschakeld, en de eigen schakelaar Webzoeken van de gebruiker aan staat. Breek één schakel en de tool is er gewoon niet.\n\n**Geheugenextractie geeft nooit een fout** — het leent alleen de Fast-laag en vertraagt de wachtrij.",
        ],
        now: "**Een laag zonder model** faalt luid en nuttig. Vraag om Swarm terwijl er niets is toegewezen en het antwoord is *\"Er is geen model geconfigureerd voor de laag Swarm. Vraag een beheerder er een in te stellen bij Chatmodellagen › Swarm (Direct).\"*\n\n**Een ontbrekende zoekbackend faalt stilletjes.** Webzoeken verschijnt alleen als de provider niet Uitgeschakeld is, er een bruikbare backend bestaat (een Agent Search-URL of een Serper-sleutel), de integraties van de organisatie agent-search bevatten, de agent externe tools niet heeft uitgeschakeld, en de eigen schakelaar Webzoeken van de gebruiker aan staat. Breek één schakel en de tool is er gewoon niet.\n\n**Geheugenextractie geeft nooit een fout** — het leent alleen de Fast-laag en vertraagt de wachtrij.",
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
        console.log(`[Migration] update-nl-learn-bing-retired-2026-12 applied (${reworded} reworded)`);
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
