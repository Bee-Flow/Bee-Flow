/**
 * Where a library row opens. The list (with `kind=document`) also carries
 * notebooks, spreadsheets and real files: a notebook has its own screen, and
 * a spreadsheet or a file is not a text the page editor can load (it would
 * show an empty page and autosave over nothing). Pages, presentations and
 * laid-out documents open in the editor.
 */

const ELSEWHERE: Record<string, (id: string) => string> = {
    notebook: (id) => `/notebooks/${id}`,
    spreadsheet: (id) => `/documents/sheet/${id}`,
    file: (id) => `/documents/file/${id}`,
};

export const opensInEditor = (docType: string): boolean => !Object.hasOwn(ELSEWHERE, docType);

export function documentRoute(row: { id: string; docType: string }): string {
    const id = encodeURIComponent(row.id);
    const elsewhere = opensInEditor(row.docType) ? undefined : ELSEWHERE[row.docType];
    return elsewhere ? elsewhere(id) : `/documents/${id}`;
}
