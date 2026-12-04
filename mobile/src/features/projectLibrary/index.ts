/**
 * A team project's Library (its documents with their folders, and the
 * reference Bee reads) and its Meetings. The project screen hands in what
 * the project's listing holds; the Library reads its folders and files
 * itself. Import from '@/features/projectLibrary'.
 */

export { LibraryTab, type LibraryTabProps } from './components/LibraryTab';
export { MeetingsTab } from './components/MeetingsTab';

export type { LibraryDocument, LibraryItem, LibraryRole, ProjectMeeting } from './model/types';
