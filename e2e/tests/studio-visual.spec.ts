import type { Page } from '@playwright/test';
import { test, expect, AUTH_FILE } from './fixtures';

// The standard Studio stack includes the managed compiler. No external model or provider is needed.
test.use({ storageState: AUTH_FILE, viewport: { width: 1680, height: 980 } });
const disabled = (value?: string) => /^(0|false|off|no)$/i.test(value?.trim() ?? '');
test.skip(disabled(process.env.STUDIO_APP_CODE_ENABLED) || disabled(process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED),
  'Code components explicitly disabled on this stack');

function editor(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const click = (name: string) => button(name).click();
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const picker = (name: string) => page.getByRole('combobox', { name, exact: true });
  const part = (index = 0) => page.locator('iframe[data-cms-frame=react]').nth(index)
    .contentFrame().locator('iframe').contentFrame();
  const save = async (change: () => Promise<unknown>) => {
    const written = page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith('/definition'));
    await change();
    expect((await written).ok()).toBe(true);
    await expect(page.getByTestId('save-status-chip')).toHaveAttribute('title', /Saved/);
  };
  return { button, click, field, picker, part, save };
}

test('build, customise and reuse a visual React part across Studio screens', async ({ page, runId }) => {
  const { click, field, picker, part, save } = editor(page);
  await page.goto('/app/studio/apps');
  await click('New app');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').first().fill('Studio ' + runId);
  await click('Create app');
  await click('Reusable components');
  const identity = page.url();
  const label = 'Activity summary';
  await field('New component name').fill(label);
  await save(() => click('Create and add'));
  const heading = part().getByRole('heading', { level: 2 });
  await expect(heading).toHaveText(label);
  await heading.click();
  const local = 'Only here';
  await save(() => field('Text').fill(local));
  await expect(heading).toHaveText(local);

  await part().locator('section').first().click({ position: { x: 5, y: 5 } });
  await save(() => picker('Add inside this part').selectOption('button'));
  const action = part().getByRole('button');
  await action.click();
  await save(() => field('Text').fill('Review'));
  await expect(action).toHaveText('Review');
  await save(() => click('Undo'));
  await expect(action).toHaveText('Button');
  await save(() => click('Redo'));
  await expect(action).toHaveText('Review');

  await click('Reusable components');
  const reuse = () => dialog.getByRole('button', { name: label, exact: true }).click();
  await save(reuse);
  const second = part(1).getByRole('heading');
  await expect(second).toHaveText(label);
  await second.click();
  await picker('Apply changes to').selectOption('shared');
  const shared = 'Changed everywhere';
  await save(() => field('Text').fill(shared));
  await expect(heading).toHaveText(local);
  await expect(second).toHaveText(shared);
  await expect(part(1).getByRole('button')).toHaveCount(0);

  await click('Add screen');
  await save(reuse);
  await expect(part().getByRole('heading')).toHaveText(shared);
  await expect(part().getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Use in a page' })).toBeVisible();
  expect(page.url()).toEqual(identity);
  await page.reload();
  await page.getByRole('radio', { name: 'Preview', exact: true }).click();
  await expect(heading).toHaveText(local);
  await expect(action).toHaveText('Review');
  await expect(second).toHaveText(shared);
  await click(label);
  await expect(heading).toHaveText(shared);
  await expect(action).toHaveCount(0);
});

test('use data rules and reusable controls together in a template', async ({ page, runId }) => {
  const { click, button, field, picker, part, save } = editor(page);
  const tab = (name: string) => page.getByText(name, { exact: true }).first().click();
  const refused = 'Choose a different display name.';
  const added = 'Studio test person';
  await page.goto('/app/studio/apps');
  await click('New app');
  await tab('From template');
  const dialog = page.getByRole('dialog').last();
  await dialog.getByRole('textbox').first().fill('Directory ' + runId);
  await dialog.getByRole('button', { name: /^Team directory/ }).first().click();
  const data = page.getByRole('radio', { name: 'Data', exact: true });
  await expect(data).toBeVisible();
  const identity = page.url();
  await data.click();
  await expect(page).toHaveURL(identity + '/data');
  await tab('Business rules');
  await click('New rule');
  await field('Rule name').fill('Display name check');
  await picker('Field').selectOption('name');
  await picker('Condition').selectOption('ne');
  await field('Value').fill('Reserved');
  await field('Message when a change is refused').fill(refused);
  await click('Test examples');
  await click('Save draft');
  await click('Review and test');
  await expect(page.getByText('All checks passed. No conflicts found.', { exact: true })).toBeVisible();
  await click('Activate changes');
  await expect(button('Test active rules')).toBeVisible();
  await tab('Tables');
  await click('View rows');
  await button('Add a row').first().click();
  await field('Name').fill('Reserved');
  await click('Add');
  await expect(page.getByText(refused)).toBeVisible();
  await field('Name').fill(added);
  await click('Add');
  await expect(page.getByText(added).first()).toBeVisible();
  await button('Close').last().click();
  await page.getByRole('radio', { name: 'Edit', exact: true }).click();
  await click('Reusable components');
  const label = 'Team insights';
  await field('New component name').fill(label);
  await save(() => click('Create and add'));
  const heading = part().getByRole('heading');
  await expect(heading).toHaveText(label);
  expect(page.url()).toEqual(identity);
  await page.reload();
  await page.locator('iframe[data-cms-frame=react]').first().scrollIntoViewIfNeeded();
  await expect(heading).toHaveText(label);
  await expect(page.getByText(added).first()).toBeVisible();
  await expect(page.getByText('Reserved', { exact: true })).toHaveCount(0);
});

test('use the same editable app, menu and screen finder in a phone and tablet preview', async ({ page, runId }) => {
  const { click, field, picker, part, save } = editor(page);
  await page.goto('/app/studio/apps');
  await click('New app');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').first().fill('Menu ' + runId);
  await click('Create app');
  await click('Reusable components');
  await field('New component name').fill('My overview');
  await save(() => click('Create and add'));
  await expect(part().getByRole('heading')).toHaveText('My overview');
  await page.reload();
  await save(() => field('Menu label').fill('Start'));
  const styles = page.getByRole('radiogroup', { name: 'Navigation style' });
  await save(() => styles.getByRole('radio', { name: 'Sidebar', exact: true }).click());
  await page.getByText('Menu appearance', { exact: true }).click();
  await save(() => picker('Menu position').selectOption('right'));
  await save(() => picker('On small screens').selectOption('bottom'));
  for (const name of ['Show menu for a single screen', 'Show screen search']) {
    await save(() => page.getByText(name, { exact: true }).click());
    await expect(page.getByRole('switch', { name })).toBeChecked();
  }
  await page.reload();
  const selectDevice = (name: string) => page.getByRole('radio', { name, exact: true }).click();
  await selectDevice('Preview');
  await expect(page.locator('.app-menu-right')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find a screen' })).toBeVisible();
  const frame = page.frameLocator('iframe[data-studio-device]');
  const view = frame.frameLocator('iframe[data-cms-frame=react]').first().frameLocator('iframe');
  await selectDevice('Phone, 390 px');
  await expect(view.getByRole('heading')).toHaveText('My overview');
  const bottom = frame.locator('.app-menu-bottom');
  await expect(bottom).toBeInViewport({ ratio: 0.99 });
  await bottom.getByRole('button', { name: 'Start' }).click();
  await frame.getByRole('button', { name: 'Find a screen' }).click();
  const finder = frame.getByRole('combobox', { name: 'Find a screen' });
  await finder.fill('Start');
  await expect(frame.getByRole('option')).toHaveText(/Start/);
  await finder.press('Enter');
  await expect(finder).toBeHidden();
  await selectDevice('Tablet, 834 px');
  await expect(bottom).toBeHidden();
  await expect(view.getByRole('heading')).toHaveText('My overview');
});
