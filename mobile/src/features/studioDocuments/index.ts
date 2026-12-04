/**
 * Studio Documents: invoices, quotes, letters and presentations — the web's
 * Studio "Documents" section (/api/studio-documents). Import from
 * '@/features/studioDocuments'.
 *
 * Not features/documents, which is the knowledge-base file list.
 */

export { StudioDocumentsScreen } from './screens/StudioDocumentsScreen';
export { StudioDocumentScreen } from './screens/StudioDocumentScreen';
export { useStudioDocument, useStudioDocumentPages } from './hooks/queries';
export { LibraryFileScreen } from './screens/LibraryFileScreen';
export { SpreadsheetScreen } from './screens/SpreadsheetScreen';
export { ChatFilesScreen } from './screens/ChatFilesScreen';
export { DriveFoldersScreen } from './screens/DriveFoldersScreen';
export { DriveFolderScreen } from './screens/DriveFolderScreen';

export { FillPanel } from './components/fill/FillPanel';
export { templateFillRefs, type TemplateFillRef } from './model/fillRefs';
