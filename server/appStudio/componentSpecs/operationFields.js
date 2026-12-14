// @typecheck strict
'use strict';

// The same row vocabulary in the three operational views. A nil mapping is
// deliberately different from a named column the viewer cannot read.
const field = (/** @type {string | null} */ key) => ({ type: 'string', maxLen: 120, default: key });
const rows = () => ({ type: 'binding', default: { kind: 'static', value: [] } });
const fields = () => ({
    source: rows(),
    pagination: { type: 'enum', values: ['loadMore'], default: 'loadMore' },
    idKey: field('id'),
    titleKey: field('title'),
});

module.exports = { fields, field, rows };
