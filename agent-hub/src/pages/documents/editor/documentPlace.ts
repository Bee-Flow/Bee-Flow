// Where the open document was opened from: the Documents library, or a project
// (whose tab with its documents is its Library). Back goes there, by that name.

import { createContext, useContext } from 'react';

export type DocumentPlace = 'documents' | 'project';

const PlaceContext = createContext<DocumentPlace>('documents');

/** Around an editor shown inside a project: `<DocumentPlaceProvider value="project">`. */
export const DocumentPlaceProvider = PlaceContext.Provider;

export const useDocumentPlace = (): DocumentPlace => useContext(PlaceContext);
