// POST /api/studio-documents/files/new/abandon: a new, empty file whose chat was left without a word goes, with that
// chat (the server also clears such files at the person's next new file).

import { useMutation } from '@tanstack/react-query';
import { abandonNewFile } from '../libraryFilesApi';

export function useAbandonNewFileMutation() {
    return useMutation<void, Error, string>({ mutationFn: abandonNewFile });
}
