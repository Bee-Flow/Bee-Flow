// @typecheck strict
'use strict';

// How the step hands documents to the model.
//   'auto'   — extracted text; page images only when the text layer fails;
//              plus a native PDF document block when the provider takes one.
//   'text'   — text only, never pictures. Cheap; right for a purchase order.
//   'images' — FORCE page rendering even when the text layer is dense. A
//              vector technical drawing has a rich text layer, so 'auto'
//              never rasterises it and the model never sees the geometry —
//              this mode exists for exactly that document.
const AI_DOCUMENT_MODES = ['auto', 'text', 'images'];
const PHOTO_DETAILS = {
    type: 'boolean', since: 3,
    description: 'Show the model close-ups of small print in a large photo. '
        + 'Adds four overlapping views of the first eligible photo alongside the full images, within the request limits. '
        + 'Use with a vision model in auto or images mode. Off by default. Extra images can increase cost.',
};

module.exports = {
    documentMode: { type: 'enum', values: AI_DOCUMENT_MODES, default: 'auto' },
    photoDetails: PHOTO_DETAILS,
};
