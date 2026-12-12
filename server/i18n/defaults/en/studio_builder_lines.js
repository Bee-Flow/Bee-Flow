// @typecheck strict
// English GUI defaults — namespace "studio_builder_lines": every key whose part before the first "." is "studio_builder_lines".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/studio_builder_lines.json. The lines the App Studio AI builder's server writes into the chat itself, after or
// before the model's reply (usecases/ai/appStudioBuilder/turnLine.mts), in the person's language.
module.exports = {
    "studio_builder_lines.held_for_owner": "This change waits for the owner of the app, who confirms it in Roles → Builders: {reasons}",
    "studio_builder_lines.phase_pause": "I paused between phases to stay within the build budget — continue to build the next phase.",
    "studio_builder_lines.repeated_added": "I added those components once and was then asked to add them again three times — they are in the app once ({list}). Everything built so far is saved. Tell me what should come next — for example the action that saves the form, or another screen.",
    "studio_builder_lines.repeated_same": "I tried the same change three times and the builder refused it each time ({tool}: {reason}). Everything built so far is saved. Tell me how you want to proceed — for example a different table, column or screen.",
    "studio_builder_lines.repeated_streak": "I tried {tool} {count} times in a row and the builder refused each one (last reason: {reason}). Everything built so far is saved. Tell me how you want to proceed — for example a different table, column or screen.",
    "studio_builder_lines.saved": "The app validates — saved as it stands. Tell me what to adjust next.",
    "studio_builder_lines.saved_budget": "I ran out of build turns but the app validates — saved as-is. Tell me what to adjust next.",
    "studio_builder_lines.vision_many": "⚠️ The selected model ({model}) can't see images, so your {count} attached images were ignored. Switch to a vision-capable model to have me look at them, or describe what you want in words.",
    "studio_builder_lines.vision_one": "⚠️ The selected model ({model}) can't see images, so your 1 attached image was ignored. Switch to a vision-capable model to have me look at it, or describe what you want in words.",
};
