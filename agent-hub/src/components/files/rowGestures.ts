// The mouse habits people bring from Explorer, Finder and Drive, for a list of files: a right-click on a row opens the
// row's own menu (the ⋯ at its end), a double-click opens the row once (its second click must not land on whatever
// moved under the pointer when the first one opened it), and a row can be dragged onto a folder.
import type { DragEvent, MouseEvent } from 'react';

/** The type a dragged document carries; a folder that is dropped on reads it. */
export const DOCUMENT_DRAG_TYPE = 'application/x-beeflow-document';

/** A right-click on a row opens the row's menu, where it has one (the menu's wrapper is marked `data-row-menu`). */
export function openRowMenu(e: MouseEvent<HTMLElement>): void {
    const button = e.currentTarget.closest('li')?.querySelector<HTMLButtonElement>('[data-row-menu] button');
    if (!button) return;
    e.preventDefault();
    button.click();
}

/** The second click of a double-click: the first one already opened the row. */
export const isRepeatClick = (e: Pick<MouseEvent, 'detail'>): boolean => e.detail > 1;

/** What a row that can be filed puts on a drag: its document id. */
export function dragDocument(id: string) {
    return {
        draggable: true,
        onDragStart: (e: DragEvent<HTMLElement>) => {
            e.dataTransfer.setData(DOCUMENT_DRAG_TYPE, id);
            e.dataTransfer.effectAllowed = 'move';
        },
    };
}

/** Whether a drag carries a document (a file from the desktop does not). */
export const carriesDocument = (e: DragEvent<HTMLElement>): boolean => Array.from(e.dataTransfer?.types ?? []).includes(DOCUMENT_DRAG_TYPE);
