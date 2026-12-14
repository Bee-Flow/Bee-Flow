// @typecheck strict
// English GUI defaults — namespace "studio_builder_lines": every key whose part before the first "." is "studio_builder_lines".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/studio_builder_lines.json. The lines the App Studio AI builder's server writes into the chat itself, after or
// before the model's reply (usecases/ai/appStudioBuilder/turnLine.mts), in the person's language.
module.exports = {
    "studio_builder_lines.held_apply": "Apply this change",
    "studio_builder_lines.held_skip": "Leave it as it is",
    "studio_builder_lines.held_header": "Confirm change",
    "studio_builder_lines.held_header_live": "Confirm change to the live app",
    "studio_builder_lines.code_live": "Allow the custom component “{component}” on a public page? Visitors can see the data passed to it without signing in.",
    "studio_builder_lines.code_ai": "Allow “{event}” in “{component}” to send data to the configured AI provider? This grants the app permission to make requests that may incur costs.",
    "studio_builder_lines.code_external": "Allow “{event}” in “{component}” to send data outside Bee Flow through {steps}?",
    "studio_builder_lines.code_separate": "The other actions on this component are connected separately.",
    "studio_builder_lines.held_header_code": "Confirm change to app code",
    "studio_builder_lines.held_header_test": "Confirm test change",
    "studio_builder_lines.held_header_baseline": "Approve screen baseline",
    "studio_builder_lines.held_waits": "This change waits for your confirmation on the card.",
    "studio_builder_lines.held_for_owner": "This change waits for the owner of the app, who confirms it in Roles → Builders: {reasons}",
    "studio_builder_lines.phase_pause": "I paused between phases to stay within the build budget — continue to build the next phase.",
    "studio_builder_lines.repeated_added": "I added those components once and was then asked to add them again three times — they are in the app once ({list}). Everything built so far is saved. Tell me what should come next — for example the action that saves the form, or another screen.",
    "studio_builder_lines.data_budget": "I stopped here: this question used the budget of one turn. What I found so far is above; ask a narrower question to go on.",
    "studio_builder_lines.repeated_same": "I tried the same change three times and the builder refused it each time ({tool}: {reason}). Everything built so far is saved. Tell me how you want to proceed — for example a different table, column or screen.",
    "studio_builder_lines.repeated_streak": "I tried {tool} {count} times in a row and the builder refused each one (last reason: {reason}). Everything built so far is saved. Tell me how you want to proceed — for example a different table, column or screen.",
    "studio_builder_lines.screen_limit": "No screen added: you asked for {n} screens, so its content goes on the screens the app has.",
    "studio_builder_lines.screen_limit_one": "No screen added: you asked for one screen, so its content goes on that screen.",
    "studio_builder_lines.saved": "The app validates — saved as it stands. Tell me what to adjust next.",
    "studio_builder_lines.saved_budget": "I ran out of build turns but the app validates — saved as-is. Tell me what to adjust next.",
    "studio_builder_lines.vision_many": "⚠️ The selected model ({model}) can't see images, so your {count} attached images were ignored. Switch to a vision-capable model to have me look at them, or describe what you want in words.",
    "studio_builder_lines.vision_one": "⚠️ The selected model ({model}) can't see images, so your 1 attached image was ignored. Switch to a vision-capable model to have me look at it, or describe what you want in words.",
};
