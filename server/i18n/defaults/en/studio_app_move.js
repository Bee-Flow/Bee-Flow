// @typecheck strict
// English GUI defaults — namespace "studio_app_move": every key whose part before the first "." is "studio_app_move".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
module.exports = {
    'studio_app_move.changed': 'Changed. Save the data model to move the data.',
    'studio_app_move.edit_field': 'Edit field',
    'studio_app_move.intro': 'Its rows are safe, but the app cannot read or change them until they move. Save the data model to move them.',
    'studio_app_move.intro_fields': 'Its rows are safe, but the app cannot read or change them until they move. Change the fields below, then save the data model: saving moves the data.',
    'studio_app_move.gate_move': 'Move the data',
    'studio_app_move.gate_move_hint': 'This needs the data of the app on the new database. Move the data first: save the data model to move it.',
    'studio_app_move.gate_server_hint': 'This needs the data of the app on the new database, and this server keeps app data in SQLite. Ask the administrator to switch the server to Postgres.',
    'studio_app_move.gate_title': 'This needs the data on the new database',
    'studio_app_move.keep_values': 'Keep its current values as a plain field',
    'studio_app_move.last_error': 'The last attempt stopped with: {error}',
    'studio_app_move.reason.division_by_zero': 'The expression divides by zero for at least one row.',
    'studio_app_move.reason.duplicate_values': 'The field must be unique, but at least two rows hold the same value.',
    'studio_app_move.reason.generated_chain': 'The new database does not let a stored computed field read another stored computed field.',
    'studio_app_move.reason.invalid_value': 'At least one row holds a value this field cannot store on the new database.',
    'studio_app_move.reason.not_deterministic': 'A stored computed field may only use functions that always give the same answer for the same row.',
    'studio_app_move.reason.other': 'The new database refused this field.',
    'studio_app_move.reason.timeout': 'Moving this table took longer than the database allows.',
    'studio_app_move.reason.type_mismatch': 'The expression mixes types the new database cannot combine.',
    'studio_app_move.reason.unknown_column': 'The expression names a column the table does not have.',
    'studio_app_move.reason.unknown_function': 'The expression calls a function the new database does not have.',
    'studio_app_move.saved_and_moved': 'Data model saved. The data of this app is now on the new database.',
    'studio_app_move.saved_and_moved_emptied': 'Data model saved. The data of this app is now on the new database. {n} values did not fit their field and were left empty.',
    'studio_app_move.title': 'The data of this app is not on the new database yet',
};
