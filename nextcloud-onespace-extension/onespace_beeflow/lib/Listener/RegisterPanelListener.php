<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Listener;

use OCA\OneSpace\Event\RegisterPanelEvent;
use OCA\OneSpaceBeeFlow\AppInfo\Application;
use OCA\OneSpaceBeeFlow\Service\Availability;
use OCA\OneSpaceBeeFlow\Service\Translations;
use OCP\AppFramework\Services\IInitialState;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;

/** @implements IEventListener<RegisterPanelEvent> */
final class RegisterPanelListener implements IEventListener {
    public function __construct(
        private Availability $availability,
        private Translations $translations,
        private IInitialState $state,
    ) {
    }

    public function handle(Event $event): void {
        if (!$event instanceof RegisterPanelEvent || $event::API_VERSION !== 1) {
            return;
        }
        $icon = $this->availability->iconFor($event->user);
        if ($icon === null) {
            return;
        }
        $catalog = $this->translations->catalog();
        $event->register(Application::ID, Availability::ENTRY, 'bee-flow', 'Bee Flow', $icon,
            $this->translations->actions($catalog['messages']));
        $this->state->provideInitialState('i18n', $catalog);
    }
}
