<?php

declare(strict_types=1);

return [
    'routes' => [
        ['name' => 'settings#personal', 'url' => '/personal', 'verb' => 'POST'],
        ['name' => 'settings#save', 'url' => '/settings', 'verb' => 'POST'],
        ['name' => 'page#index', 'url' => '/', 'verb' => 'GET'],
        ['name' => 'session#issue', 'url' => '/session', 'verb' => 'POST'],
    ],
];
