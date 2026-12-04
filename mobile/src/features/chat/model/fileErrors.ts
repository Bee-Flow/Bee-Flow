/**
 * What a refused file act says: the server's code as a sentence of Documents
 * (the web's library_files.errors.*), else the general words of the refusal.
 */

import { ApiError } from '@/core/api/client';
import { describeError } from '@/core/api/errors';

type Say = (key: string, fallback: string) => string;

const SENTENCES: Readonly<Record<string, string>> = {
    file_type_unsupported: 'Documents keeps Word, Excel, PowerPoint and PDF files and pictures.',
    file_macro_unsupported: 'Files with macros (.docm, .xlsm, .pptm) cannot be added to Documents.',
    file_too_large: 'This file is larger than Documents keeps.',
    file_empty: 'This file is empty.',
    file_unsafe: 'This file did not pass the virus check.',
    file_limit_reached: 'You have reached the number of files Documents keeps for one person.',
    file_read_only: 'You can read this file, but not change it.',
    too_many_versions: 'This file already has the most versions that are kept for one file.',
    file_not_found: 'This file could not be found.',
    file_sealed: 'This file cannot be opened.',
    already_in_documents: 'This file is already in Documents.',
    project_role: 'Only an editor of the project can add files to it.',
    conversation_not_found: 'This conversation could not be found.',
    storage_unavailable: 'File storage is not available right now. Try again in a minute.',
};

/** The sentence for a refused file act. */
export function fileErrorText(error: unknown, t: Say): string {
    const code = error instanceof ApiError ? error.code : undefined;
    const fallback = code ? SENTENCES[code] : undefined;
    return fallback && code ? t(`library_files.errors.${code}`, fallback) : describeError(error).message;
}
