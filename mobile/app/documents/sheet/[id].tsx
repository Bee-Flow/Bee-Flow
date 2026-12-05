/** One Bee Flow sheet, read-only on the phone. The screen lives in features/studioDocuments. */

import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { SpreadsheetScreen } from '@/features/studioDocuments';

export default function SpreadsheetRoute() {
    const { id } = useLocalSearchParams<{ id: string }>();
    return <SpreadsheetScreen documentId={id ?? ''} />;
}
