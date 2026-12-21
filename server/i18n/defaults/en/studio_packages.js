// @typecheck strict
// Installation-wide admission of exact package revisions for Studio apps.
module.exports = {
    "studio_packages.description": "Manage app imports across all organisations on this server. Review and test an installed release before allowing it. Revoking access blocks new builds and restores. Published apps keep their saved code.",
    "studio_packages.pending": "Test this release before allowing it in apps.",
    "studio_packages.review": "Review package details",
    "studio_packages.license": "Licence",
    "studio_packages.integrity": "Lockfile integrity",
    "studio_packages.revision": "Release fingerprint",
    "studio_packages.bundle": "Included only in apps that import it",
    "studio_packages.frame": "Provided by the shared React runtime",
    "studio_packages.dependencies": "Dependencies",
    "studio_packages.previous": "Previously approved version {version}",
    "studio_packages.test": "Test release",
    "studio_packages.test_label": "Test {name} {version}",
    "studio_packages.testing": "Testing…",
    "studio_packages.tested": "Type check, build and rendering passed.",
    "studio_packages.compiler_failed": "The type check or build failed. Check the compiler installation and limits.",
    "studio_packages.runtime_failed": "The rendering test failed. Check the installed React runtime.",
    "studio_packages.ready": "You can now allow this release.",
    "studio_packages.failed": "Could not save this decision. Check the current release and test it again.",
    "studio_packages.toolchain": "Compiler",
    "studio_packages.checked_at": "Last test",
    "studio_packages.artifact": "Test bundle fingerprint"
};
