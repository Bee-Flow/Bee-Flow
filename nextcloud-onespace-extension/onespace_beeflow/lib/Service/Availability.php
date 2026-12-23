<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Service;

use OCA\OneSpaceBeeFlow\AppInfo\Application;
use OCP\App\IAppManager;
use OCP\Config\IUserConfig;
use OCP\IAppConfig;
use OCP\INavigationManager;
use OCP\IURLGenerator;
use OCP\IUser;

final class Availability {
    private const NATIVE = 'beeflow_link';
    public const ENTRY = 'app_api_bee_flow_main';

    public function __construct(
        private IAppConfig $config,
        private IAppManager $apps,
        private INavigationManager $navigation,
        private IUserConfig $preferences,
        private IURLGenerator $urls,
    ) {
    }

    /** @return array{id: string, icon: string}|null */
    public function panelFor(?IUser $user): ?array {
        if (!$user || !is_file(__DIR__ . '/../../js/assistant.js') || !is_file(__DIR__ . '/../../css/integrations.css')
            || !$this->apps->isEnabledForUser(Application::ID, $user)
            || !$this->apps->isEnabledForUser('onespace', $user)
            || !$this->preferences->getValueBool($user->getUID(), 'onespace', 'layout', true)
            || version_compare($this->apps->getAppVersion('onespace'), '2.6.0', '<')) {
            return null;
        }
        $root = rtrim($this->urls->getAbsoluteURL('/'), '/');
        $prefixes = [$root, (string)parse_url($root, PHP_URL_PATH)];
        $items = $this->navigation->getAll();
        // Keep the installed transport by default. Switching is explicit per user.
        if ($this->preferences->getValueString($user->getUID(), self::NATIVE, 'transport', '') === 'native') {
            $origin = strtolower(rtrim($this->config->getValueString(self::NATIVE, 'origin', ''), '/'));
            if (str_starts_with($origin, 'https://') && str_ends_with($origin, ':443')) {
                $origin = substr($origin, 0, -4);
            }
            $scope = json_decode($this->config->getValueString(self::NATIVE, 'enabled', ''), true);
            if (!is_array($scope) || !array_is_list($scope) || $scope === []
                || !$this->apps->isEnabledForUser(self::NATIVE, $user)
                || version_compare($this->apps->getAppVersion(self::NATIVE), '0.3.2', '<')
                || !$this->config->getValueBool(self::NATIVE, 'embed', false)
                || $origin === '' || $origin !== $this->config->getValueString(self::NATIVE, 'paired_origin', '')) {
                return null;
            }
            foreach ($items as $item) {
                if (($item['id'] ?? '') !== self::NATIVE || ($item['app'] ?? '') !== self::NATIVE) {
                    continue;
                }
                foreach ($prefixes as $prefix) {
                    foreach (['/apps/', '/index.php/apps/'] as $path) {
                        $target = $prefix . $path . self::NATIVE;
                        $href = $item['href'] ?? '';
                        if ($href === $target || $href === $target . '/') {
                            return ['id' => self::NATIVE, 'icon' => $this->urls->imagePath(self::NATIVE, 'app.svg')];
                        }
                    }
                }
            }
            return null;
        }
        if (!$this->apps->isEnabledForUser('app_api', $user)) {
            return null;
        }
        foreach ($items as $item) {
            if (($item['id'] ?? '') !== self::ENTRY || ($item['app'] ?? '') !== 'app_api') {
                continue;
            }
            $href = (string)($item['href'] ?? '');
            foreach ($prefixes as $prefix) {
                foreach (['/apps/app_api/', '/index.php/apps/app_api/'] as $path) {
                    $base = $prefix . $path;
                    $target = $base . 'embedded/bee_flow/main';
                    if ($href === $target || $href === $target . '/') {
                        $icon = $base . 'proxy/bee_flow/img/app';
                        return ['id' => self::ENTRY, 'icon' => ($item['icon'] ?? '') === $icon . '-dark.svg' ? $icon . '-dark.svg' : $icon . '.svg'];
                    }
                }
            }
        }
        return null;
    }
}
