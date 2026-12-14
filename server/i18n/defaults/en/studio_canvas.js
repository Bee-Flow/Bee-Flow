// @typecheck strict
// English GUI defaults — namespace "studio_canvas": every key whose part before the first "." is "studio_canvas".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/studio_canvas.json. App Studio canvas: the starting texts of a component placed by hand, and the
// finding about a field that stands outside a form.
module.exports = {
    'studio_canvas.default.button_label': 'Button',
    'studio_canvas.default.checkbox_label': 'Yes',
    'studio_canvas.default.checkbox_name': 'agree',
    'studio_canvas.input_outside_form': 'The field “{label}” is not in a form, so its value is never sent. Move it into the form.',
    'studio_canvas.input_outside_form_unnamed': 'A field is not in a form, so its value is never sent. Move it into a form.',
};
