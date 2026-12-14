import { expect, test } from '@playwright/test';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { PRO } from './support/data';
import { signIn } from './support/helpers';
import { seed } from './support/seed';

const SECOND = 'Rua Segunda, 20 - Recreio dos Bandeirantes, Rio de Janeiro - RJ';

test.beforeAll(async () => {
  await seed();
  if (!getApps().length) initializeApp({ projectId: 'demo-find-your-beauty' });
  await getFirestore()
    .doc(`professionals/${PRO.uid}`)
    .update({ moreAddresses: [{ address: SECOND, position: { lat: -23.02, lng: -43.46 } }] });
});

test('the page of the professional shows every address', async ({ page }) => {
  await page.goto(`/explorar/${PRO.uid}`);
  await expect(page.getByText(/Rua Segunda, 20/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copiar endereço' })).toHaveCount(2);
});

test('the professional sees the other address, can add one and remove it', async ({ page }) => {
  await signIn(page, PRO.email, 'professional');
  await page.goto('/pro/perfil');
  const fields = page.getByRole('combobox', { name: 'Endereço' });
  await expect(fields).toHaveCount(2);
  await expect(fields.nth(1)).toHaveValue(SECOND);

  await page.getByRole('button', { name: 'Adicionar outro endereço' }).click();
  await expect(fields).toHaveCount(3);
  await page.getByRole('button', { name: 'Remover endereço' }).last().click();
  await expect(fields).toHaveCount(2);
});
