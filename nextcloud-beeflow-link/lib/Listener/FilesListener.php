<?php

declare(strict_types=1);

namespace OCA\BeeflowLink\Listener;

use OCA\BeeflowLink\AppInfo\Application;
use OCA\BeeflowLink\Service\Workspace;
use OCA\Files\Event\LoadAdditionalScriptsEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\IAppConfig;
use OCP\IUserSession;
use OCP\Util;

/** @implements IEventListener<LoadAdditionalScriptsEvent> */
final class FilesListener implements IEventListener {
    public function __construct(
        private IAppConfig $config,
        private IUserSession $session,
        private Workspace $workspace,
    ) {
    }

    public function handle(Event $event): void {
        if ($event instanceof LoadAdditionalScriptsEvent && $this->workspace->allowed($this->session->getUser())
            && $this->config->getValueBool(Application::APP_ID, 'files', false)
            && $this->workspace->isPaired()) {
            Util::addScript(Application::APP_ID, 'files');
        }
    }
}
