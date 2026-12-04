// A real file in the library as the shared file parts draw it: its versions as the timeline's lines (when, what,
// its own download), the lines before they are read (only the number, from the list row), and the file as the
// chat's file panel reads it (one card per version, so the panel steps through them as it does in a chat).
import type { TimelineVersion } from '@/components/files/VersionTimeline';

// The file and its versions, and their timeline: shared with the chat's file card (components/files/libraryVersions).
export { libraryMessages, libraryTimeline, useLibraryFile } from '@/components/files/libraryVersions';

/** The lines of a file whose versions are not read yet: the numbers only (the list row knows how many). */
export function versionNumbers(count: number): TimelineVersion[] {
    return Array.from({ length: Math.max(0, count) }, (_, i) => ({ version: count - i, newest: i === 0 }));
}
