/** One level of a connected folder; `parent` is the folder inside it, `name` its title. The screen lives in features/studioDocuments. */

import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { DriveFolderScreen } from '@/features/studioDocuments';

export default function DriveFolderRoute() {
    const { id, parent, name } = useLocalSearchParams<{ id: string; parent?: string; name?: string }>();
    return <DriveFolderScreen connectionId={id ?? ''} parent={parent} name={name} />;
}
