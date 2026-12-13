import { expect, test } from '@playwright/test';
import { PRO } from './support/data';
import { signIn } from './support/helpers';
import { seed } from './support/seed';

test.beforeEach(async () => {
  await seed();
});

test.describe('the states and cities where the professional works', () => {
  test('a state and a city are added and removed from the list', async ({ page }) => {
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');

    // The seeded professional works in Rio de Janeiro
    const chips = page.getByRole('list', { name: 'Cidades onde você atende' });
    await expect(chips.getByText('Rio de Janeiro - RJ')).toBeVisible();

    // The city field waits for a state
    const city = page.getByRole('combobox', { name: 'Cidade' });
    await expect(city).toBeDisabled();
    await page.getByLabel('Estado').selectOption('SP');
    await city.fill('santos');
    await page.getByRole('option', { name: 'Santos', exact: true }).click();
    await expect(chips.getByText('Santos - SP')).toBeVisible();

    // The same city is not added twice
    await city.fill('santos');
    await page.getByRole('option', { name: 'Santos', exact: true }).click();
    await expect(chips.getByText('Santos - SP')).toHaveCount(1);

    // It is saved with the profile
    await expect(page.getByText('Alterações salvas')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('list', { name: 'Cidades onde você atende' })).toContainText(
      'Santos - SP',
    );

    await page.getByRole('button', { name: 'Remover Santos - SP' }).click();
    await expect(page.getByText('Santos - SP')).toHaveCount(0);
  });
});
