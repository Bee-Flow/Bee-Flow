/**
 * An early join can stop outstanding HTTP reads. Other tools do not
 * promise cancellation and must finish before the group can return.
 * Checked by the editor, validator and executor before any dispatch.
 */
export function canJoinFirstRead(branches: unknown): boolean {
    return Array.isArray(branches) && branches.length >= 2 && branches.every(branch => {
        if (!Array.isArray(branch) || branch.length !== 1) return false;
        const read = branch[0];
        return read?.type === 'http_request'
            && String(read.method ?? 'GET').toUpperCase() === 'GET'
            && !read.disabled && !read.forEach && !read.httpPagination && !read.cacheInto;
    });
}
