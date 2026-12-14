// @typecheck strict
'use strict';

/** The releases of the organisation's code libraries an app pins (code/libraryPins.mts). */
module.exports = {
    since: 5,
    shape: '{ <library name>: "sha256:<hex of a release>" }',
    description: 'The releases of the organisation\'s code libraries this app\'s code imports as @org/<name>. '
        + 'A new release of a library changes nothing until the pin moves to it and the code builds and type-checks again. Written through the Code panel, never by hand.',
};
