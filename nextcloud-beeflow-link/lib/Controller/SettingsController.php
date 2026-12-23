<?php

declare(strict_types=1);

namespace OCA\BeeflowLink\Controller;

use OCA\BeeflowLink\AppInfo\Application;
use OCA\BeeflowLink\Service\Workspace;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\RedirectResponse;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\Config\IUserConfig;
use OCP\IUserSession;
use OCP\IAppConfig;
use OCP\IRequest;
use OCP\IURLGenerator;

final class SettingsController extends Controller {
    public function __construct(
        IRequest $request,
        private IAppConfig $config,
        private Workspace $workspace,
        private IUserSession $session,
        private IUserConfig $preferences,
        private IURLGenerator $urls,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    #[NoAdminRequired]
    public function personal(bool $native = false): RedirectResponse {
        $user = $this->session->getUser();
        if ($user !== null && (!$native || ($this->workspace->allowed($user) && $this->workspace->isPaired()))) {
            $this->preferences->setValueString($user->getUID(), Application::APP_ID, 'transport', $native ? 'native' : 'classic');
        }
        return new RedirectResponse($this->urls->linkToRoute('settings.PersonalSettings.index', [
            'section' => 'additional',
        ]) . '#beeflow-workspace-personal');
    }

    // Default Nextcloud admin and CSRF checks apply. Pairing stays CLI-only.
    public function save(bool $files = false): RedirectResponse {
        $this->config->setValueBool(Application::APP_ID, 'files', $files);
        return new RedirectResponse($this->urls->linkToRoute('settings.AdminSettings.index', [
            'section' => 'additional',
        ]) . '#beeflow-workspace-admin');
    }
}
