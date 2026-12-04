// What a refused act on a file in Documents says: the server's code as the person's own sentence (namespace
// library_files.errors, e.g. a file with macros), else the general text of the refusal.
import { projectErrorInfo } from '@/api/queries/projectErrors';
import { projectErrorText } from '@/components/projects/workspace/projectErrorText';
import type { TranslateFn } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';

export function libraryFileErrorText(t: TranslateFn, error: unknown): string {
    const { code } = projectErrorInfo(error);
    if (code) {
        const key = `library_files.errors.${code}`;
        const said = t(key);
        if (said && said !== key) return said;
    }
    return projectErrorText(t, error) || messageOf(error, t('documents.library.action_failed', 'That did not work. Please try again.'));
}
