/** React Query keys for a project's Library: its document folders and its reference files. */

export const libraryKeys = {
    folders: (projectId: string) => ['projectLibrary', projectId, 'folders'] as const,
    files: (projectId: string) => ['projectLibrary', projectId, 'files'] as const,
};
