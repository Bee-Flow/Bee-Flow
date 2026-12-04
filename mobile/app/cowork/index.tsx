/**
 * Cowork — everything that runs without you, ordered by urgency. Opened from
 * Studio's Workspace group; the hub lives in features/coworkHub. A chat's
 * "Make this an assignment" opens it with `brief` (the message) and `weekday`.
 */

import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { useTranslation } from '@/core/i18n';
import { offerBrief } from '@/features/cowork';
import { CoworkHubScreen } from '@/features/coworkHub';

export default function CoworkRoute() {
    const t = useTranslation();
    const { brief, weekday } = useLocalSearchParams<{ brief?: string; weekday?: string }>();
    return <CoworkHubScreen brief={offerBrief(brief, weekday, t)} />;
}
