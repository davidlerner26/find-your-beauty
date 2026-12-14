import { expect, test } from '@playwright/test';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { PRO } from './support/data';
import { seed } from './support/seed';

test.beforeAll(async () => {
  await seed();
  if (!getApps().length) initializeApp({ projectId: 'demo-find-your-beauty' });
  const base = (await getFirestore().doc(`professionals/${PRO.uid}`).get()).data()!;
  // Eight professionals in São Paulo: more than Rio de Janeiro has, so it is the busiest city
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
    await getFirestore()
      .doc(`professionals/sp-${n}`)
      .set({
        ...base,
        ownerUid: `sp-${n}`,
        name: `Paulista ${n}`,
        email: `sp${n}@e2e.test`,
        areas: [{ state: 'SP', city: 'São Paulo' }],
      });
  }
});

test('a client sees one city at a time, and the chosen city is remembered', async ({ page }) => {
  await page.goto('/busca');
  // Without a position the city with the most professionals is shown
  await expect(page.getByRole('button', { name: /Profissionais em São Paulo - SP/ })).toBeVisible();
  await expect(page.getByText('Paulista 1').first()).toBeVisible();
  await expect(page.getByText(PRO.name)).toHaveCount(0);

  await page.getByRole('button', { name: /Profissionais em São Paulo - SP/ }).click();
  await page
    .getByRole('combobox', { name: 'Cidade' })
    .selectOption({ label: 'Rio de Janeiro - RJ' });
  await page.getByRole('button', { name: 'Mostrar resultados' }).click();
  await expect(page.getByText(PRO.name).first()).toBeVisible();
  await expect(page.getByText('Paulista 1')).toHaveCount(0);

  await page.reload();
  await expect(
    page.getByRole('button', { name: /Profissionais em Rio de Janeiro - RJ/ }),
  ).toBeVisible();
});
