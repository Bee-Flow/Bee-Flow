<?php
declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

if (PHP_SAPI !== 'cli' || __DIR__ !== '/fixture' || !is_file('config/zzz-extension-test.config.php')) {
    exit(1);
}
const ORIGIN = 'http://127.0.0.1:8765';
const ENTRY = 'app_api_bee_flow_main';
const SAMPLE = 'core/skeleton/Documents/Welcome to Nextcloud Hub.docx';
[, $user, $mode] = $argv;
$session = '/tmp/' . $user;
function check(bool $valid, string $message): void {
    global $argv;
    if (!$valid) {
        throw new RuntimeException(implode(' ', array_slice($argv, 1)) . ' - ' . $message);
    }
}

// One cookie jar per account. Do not follow redirects or fetch any embedded URL.
function request(string $path, int|array $expected, string|array|null $data = null, ?string $token = null): string {
    global $session, $headers;
    $headers = [];
    $http = curl_init(ORIGIN . '/index.php' . $path);
    curl_setopt_array($http, [
        CURLOPT_PROXY => '', CURLOPT_TIMEOUT => 60, CURLOPT_RETURNTRANSFER => true,
        CURLOPT_COOKIEFILE => "$session.cookies", CURLOPT_COOKIEJAR => "$session.cookies",
        CURLOPT_HTTPHEADER => $token !== null
            ? ['requesttoken: ' . $token, 'Accept: application/json']
            : ['Origin: ' . ORIGIN],
        CURLOPT_HEADERFUNCTION => static function ($http, $line) use (&$headers) {
            if (str_contains($line, ':')) {
                [$key, $value] = explode(':', $line, 2);
                $headers[strtolower($key)] = trim($value);
            }
            return strlen($line);
        },
    ]);
    if ($data !== null) {
        curl_setopt($http, CURLOPT_POSTFIELDS, $data);
    }
    $body = curl_exec($http);
    $status = curl_getinfo($http, CURLINFO_RESPONSE_CODE);
    check(is_string($body) && in_array($status, (array)$expected, true), "$path HTTP $status");
    return $body;
}

function requestToken(string $html): string {
    check(preg_match('/data-requesttoken="([^"]+)"/', $html, $match) === 1, 'Missing request token');
    return $match[1];
}

function initialState(string $html, string $key): array {
    check(preg_match('/id="initial-state-' . $key . '" value="([^"]+)"/', $html, $match) === 1, "Missing $key");
    return json_decode(base64_decode($match[1], true), true, flags: JSON_THROW_ON_ERROR);
}

if (in_array($mode, ['documents', 'denied'], true)) {
    // Reuse the token from the last rendered page, even after an access change.
    $token = file_get_contents("$session.token");
    $id = (int)file_get_contents("$session.id");
    $base = '/apps/onespace_beeflow';
    $allow = $mode === 'documents';
    $status = $allow ? 200 : [404, 412]; // NC35 group restriction returns 412.
    $editor = request("$base/editor/$id", $status, null, $token);
    $excerpt = request("$base/document/$id", $status, 'name=sample.docx', $token);
    $content = request("$base/documents/$id/content?name=sample.docx", $status, null, $token);
    $etag = $headers['etag'] ?? '"' . str_repeat('0', 64) . '"';
    if ($allow) {
        $info = json_decode($editor, true, flags: JSON_THROW_ON_ERROR);
        check($info['name'] === 'sample.docx' && $info['editable'] === true, 'Wrong file or permissions');
        check(!empty(json_decode($excerpt, true, flags: JSON_THROW_ON_ERROR)['items']), 'Empty excerpt');
        check($content === file_get_contents(SAMPLE) && isset($headers['etag']), 'Incorrect saved document');
        file_put_contents("$session.etag", $etag);
    } elseif (is_file("$session.etag")) {
        $etag = file_get_contents("$session.etag");
    }
    $copy = request("$base/documents/$id/copy", $allow ? 201 : $status, [
        'name' => 'sample.docx', 'etag' => $etag,
        'file' => new CURLFile(SAMPLE, 'application/octet-stream', 'sample.docx'),
    ], $token);
    if ($allow) {
        $result = json_decode($copy, true, flags: JSON_THROW_ON_ERROR);
        check($result['fileId'] > 0 && $result['fileId'] !== $id && $result['name'] !== 'sample.docx', 'No new copy');
        request("/apps/onespace/editor/$id", 404, null, $token);
    }
    exit;
}

if (!is_file("$session.cookies")) {
    $login = request('/login', 200);
    request('/login', 303, http_build_query([
        'user' => $user, 'password' => getenv('OC_PASS'), 'requesttoken' => requestToken($login),
    ]));
}
$page = $argv[4] ?? 'onespace';
$html = request("/apps/$page/", 200);
file_put_contents("$session.token", requestToken($html));
if ($mode === 'no-host') {
    check(!str_contains($html, 'initial-state-onespace') && !str_contains($html, '/onespace_beeflow/'), 'Extension active without host');
    exit;
}
$nav = initialState($html, 'onespace-navigation');
check($nav['user'] === $user && $nav['current'] === $page && isset($nav['links']['files']), 'Host navigation missing');
check(str_contains($html, '/onespace/js/layout.js?') && array_key_exists('panel', $nav), 'Host panel contract missing');

// Compare the fixture against Nextcloud's own navigation before trusting a negative test.
$native = array_column(initialState($html, 'core-apps'), null, 'id')[ENTRY] ?? null;
$path = match ($argv[3]) {
    'main', 'restricted' => '/index.php/apps/app_api/embedded/bee_flow/main',
    'collision' => '/index.php/apps/app_api/embedded/bee/flow_main',
    'absent', 'admin', 'disabled', 'missing' => null,
};
check(($native['href'] ?? null) === $path && (!$native || $native['app'] === 'app_api'), 'Unexpected AppAPI fixture ' . json_encode($native));
if ($argv[3] === 'restricted') {
    check(!isset($nav['links'][ENTRY]) && !in_array(ENTRY, array_column($nav['apps'], 'id'), true), 'Restricted menu leaked into OneSpace');
}
$panel = $nav['panel'];
$style = str_contains($html, '/onespace_beeflow/css/integrations.css?');
$strings = str_contains($html, 'id="initial-state-onespace_beeflow-i18n"');
check(!str_contains($html, '/onespace_beeflow/js/assistant.js'), 'Panel script must load lazily');
if ($mode === 'on') {
    check($panel['id'] === ENTRY && $panel['provider'] === 'onespace_beeflow' && $panel['alias'] === 'bee-flow', 'Panel identity');
    check($nav['links'][ENTRY] === $path && $panel['icon'] === $native['icon'], 'Wrong panel destination or icon');
    check($panel['script'] === '/custom_apps/onespace_beeflow/js/assistant.js?v=1.2.0', 'Wrong script URL');
    check($style && $strings && !empty(initialState($html, 'onespace_beeflow-i18n')['messages']), 'Panel CSS or translations missing');
} else {
    check($mode === 'off' && $panel === null && !$style && !$strings, 'Inactive panel exposed resources');
}
