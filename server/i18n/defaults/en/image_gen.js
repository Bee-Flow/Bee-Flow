// @typecheck strict
// English GUI defaults — namespace "image_gen": every key whose part before the first "." is "image_gen".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
module.exports = {
    "image_gen.media_menu": "Create music or video",
    "image_gen.left_hour": "{left} of {limit} images left this hour",
    "image_gen.left_day": "{left} of {limit} images left today",
    "image_gen.left_week": "{left} of {limit} images left this week",
    "image_gen.left_month": "{left} of {limit} images left this month",
    "image_gen.limit_title": "No images left for now",
    "image_gen.limit_until": "You can create images again from {time}.",
    "image_gen.limit_later": "You can create images again later.",
    "image_gen.limit_hour": "Your organisation allows {limit} images per hour.",
    "image_gen.limit_day": "Your organisation allows {limit} images per 24 hours.",
    "image_gen.limit_week": "Your organisation allows {limit} images per 7 days.",
    "image_gen.limit_month": "Your organisation allows {limit} images per 30 days.",
    "image_gen.admin_title": "Image generation",
    "image_gen.admin_desc": "Members ask for an image in the chat. The AI picks one of the models you allow here, and the limit below applies to everyone; a group or a person can have their own.",
    "image_gen.admin_models": "Models members may use",
    "image_gen.admin_models_hint": "Untick a model to stop members using it, for example the most expensive one.",
    "image_gen.admin_save_models": "Save models",
    "image_gen.admin_saved": "Saved",
    "image_gen.admin_save_failed": "The models could not be saved.",
    "image_gen.admin_one_needed": "Allow at least one model.",
    "image_gen.inherited": "Organisation: {limit}",
    "image_gen.param_type_image": "Image",
    "image_gen.param_choose": "Choose an image",
    "image_gen.param_replace": "Other image",
    "image_gen.param_remove": "Remove",
    "image_gen.param_too_large": "This image is too large, even after making it smaller. Choose a smaller one.",
    "image_gen.param_not_image": "Choose a PNG, JPEG, WebP or GIF image.",
    "image_gen.param_preview_alt": "The chosen image",
};
