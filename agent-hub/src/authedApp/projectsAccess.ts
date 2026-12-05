interface ProjectsAccessArgs {
    user: { simpleMode?: boolean | null; featureFlags?: { projects?: boolean } | null } | null | undefined;
    hasLicenseFeature: (feature: string) => boolean;
}

/**
 * Are Projects a place for this person (and Tasks with them)? The projects licence, the person's feature flag not
 * off, and not the person's own Simple Mode. One answer for the menu, More and the search.
 */
export function canOpenProjects({ user, hasLicenseFeature }: ProjectsAccessArgs): boolean {
    return !user?.simpleMode && hasLicenseFeature('projects') && user?.featureFlags?.projects !== false;
}
