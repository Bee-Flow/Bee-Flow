/** One real file in Documents (Word, Excel, PowerPoint, PDF, a picture). The screen lives in features/studioDocuments. */

import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { LibraryFileScreen } from '@/features/studioDocuments';

export default function LibraryFileRoute() {
    const { id } = useLocalSearchParams<{ id: string }>();
    return <LibraryFileScreen documentId={id ?? ''} />;
}
