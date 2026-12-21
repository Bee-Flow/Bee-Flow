/** Preserve the caller's draft type while sharing the web editor's rename operation. */
import { renameFormField as rename } from './mirror/flow/renameFormField';

export { fieldNameTaken, isValidFieldName, renameFieldPath } from './mirror/flow/renameFormField';

export function renameFormField<D>(definition: D, options: Parameters<typeof rename>[1] = {}) {
    const result = rename(definition, options);
    return { ...result, definition: result.definition as D };
}
