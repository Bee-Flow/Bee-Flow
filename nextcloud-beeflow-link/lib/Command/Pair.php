<?php

declare(strict_types=1);

namespace OCA\BeeflowLink\Command;

use OCA\BeeflowLink\Service\Workspace;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

final class Pair extends Command {
    public function __construct(private Workspace $workspace) {
        parent::__construct('beeflow_link:pair');
    }

    protected function configure(): void {
        $this->setDescription('Print the public key for the configured workspace. Pairing is specific to its origin.');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int {
        $output->writeln($this->workspace->pair());
        return Command::SUCCESS;
    }
}
