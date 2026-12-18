<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Service;

use OCP\L10N\IFactory;

/** The panel has a separate catalogue so inactive users receive none of its strings. */
final class Translations {
    public function __construct(private IFactory $languages) {
    }

    public function catalog(): array {
        $language = strtolower(explode('-', str_replace('_', '-', $this->languages->findLanguage()))[0]);
        if ($language !== 'nl') {
            $language = 'en';
            $file = __DIR__ . '/../../translations/' . $language . '.json';
            if (is_file($file) && is_readable($file)) {
                $messages = json_decode((string)file_get_contents($file), true);
                if (is_array($messages)) {
                    return compact('language', 'messages');
                }
            }
        }
        return ['language' => 'nl', 'messages' => []];
    }

    public function actions(array $messages): array {
        $labels = [
            'file' => 'Bestand bespreken met Bee Flow',
            'mail' => 'Een antwoord voorbereiden met Bee Flow',
            'card' => 'Kaart uitwerken met Bee Flow',
            'task' => 'Taak uitwerken met Bee Flow',
            'spreed' => 'Gesprek voorbereiden met Bee Flow',
        ];
        return array_map(static fn(string $key): string => $messages[$key] ?? $key, $labels);
    }
}
