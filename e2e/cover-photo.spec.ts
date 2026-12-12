import { expect, test } from '@playwright/test';
import { PRO } from './support/data';
import { signIn } from './support/helpers';
import { seed, updateProfessional } from './support/seed';

const picture = (color: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"><rect width="400" height="260" fill="${color}"/></svg>`,
  )}`;

test.beforeEach(async () => {
  await seed();
  await updateProfessional(PRO.uid, {
    gallery: [picture('#c98b9e'), picture('#8ab4c9')],
    galleryPositions: [
      { x: 80, y: 30 },
      { x: 20, y: 70 },
    ],
    imagePosition: { x: 10, y: 90 },
  });
});

test.describe('the photos of the gallery: the cards and the top of the page', () => {
  test('the profile photo can be adjusted, and the places where it is round follow it', async ({
    page,
  }) => {
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');

    const profile = page.locator('.s-foto');
    await expect(profile.locator('app-photo-positioner')).toHaveCount(1);
    // The sample screens are not on the page: they open on demand
    await expect(page.locator('.looks')).toHaveCount(0);

    // The arrows of the keyboard move the crop (the seed has it at 10% 90%)
    await profile.locator('app-photo-positioner .frame').focus();
    await page.keyboard.press('ArrowLeft');

    await profile.getByRole('button', { name: 'Ver como a foto aparece no app' }).click();
    const dialog = page.getByRole('dialog', { name: 'Como a foto aparece' });
    await expect(dialog.locator('.looks img')).toHaveCount(3);
    for (const place of ['Mensagens', 'Agendamentos', 'Favoritos']) {
      await expect(dialog.getByText(place, { exact: true })).toBeVisible();
    }
    for (const image of await dialog.locator('.looks img').all()) {
      await expect(image).toHaveAttribute('style', /object-position: 15% 90%/);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('the cards show each photo of the gallery with its crop, and the profile photo keeps its own', async ({
    page,
  }) => {
    await page.goto('/busca');

    const slides = page.locator('a.result', { hasText: PRO.name }).locator('.slide img');
    await expect(slides.nth(0)).toHaveAttribute('style', /object-position: 80% 30%/);
    await expect(slides.nth(1)).toHaveAttribute('style', /object-position: 20% 70%/);
  });

  test('a professional with no gallery shows the profile photo with its crop on the card', async ({
    page,
  }) => {
    await updateProfessional(PRO.uid, { gallery: [], galleryPositions: [] });
    await page.goto('/busca');

    const first = page.locator('a.result', { hasText: PRO.name }).locator('.slide img').first();
    await expect(first).toHaveAttribute('style', /object-position: 10% 90%/);
  });

  test('the photos of the gallery can be put in order, and the crop goes with its photo', async ({
    page,
    browser,
    baseURL,
  }) => {
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');
    // Saving unpublishes an incomplete profile (the seed has no CPF), and an unpublished one is not in the search
    await page.getByPlaceholder('000.000.000-00').fill('529.982.247-25');
    const thumbs = page.locator('.s-galeria .gallery .thumb');
    await expect(thumbs).toHaveCount(2);
    const sources = () =>
      thumbs.locator('img').evaluateAll((all) => all.map((el) => (el as HTMLImageElement).src));
    const [first, second] = await sources();
    await expect(thumbs.first().getByText('Capa')).toBeVisible();
    // The first cannot go earlier, the last cannot go later
    await expect(thumbs.first().getByRole('button', { name: 'Mover para antes' })).toBeDisabled();
    await expect(thumbs.last().getByRole('button', { name: 'Mover para depois' })).toBeDisabled();

    await thumbs.first().getByRole('button', { name: 'Mover para depois' }).click();

    // Swapped and saved: still in this order after a reload
    await expect.poll(sources).toEqual([second, first]);
    await expect(page.getByText('Alterações salvas').first()).toBeVisible();
    await page.reload();
    await expect(thumbs).toHaveCount(2);
    await expect.poll(sources).toEqual([second, first]);

    // The crop went with its photo: the card shows the second photo first, with its own crop (a visitor sees the search)
    const visitor = await browser.newContext({ baseURL });
    const search = await visitor.newPage();
    await search.goto('/busca');
    const slides = search.locator('a.result', { hasText: PRO.name }).locator('.slide img');
    await expect(slides.nth(0)).toHaveAttribute('src', second);
    await expect(slides.nth(0)).toHaveAttribute('style', /object-position: 20% 70%/);
    await expect(slides.nth(1)).toHaveAttribute('style', /object-position: 80% 30%/);
    await visitor.close();
  });

  test('a gallery with 20 photos is full: the button says so and takes no more', async ({
    page,
  }) => {
    await updateProfessional(PRO.uid, {
      gallery: Array.from({ length: 20 }, (_, i) =>
        picture(`#${(0x100000 + i * 4000).toString(16)}`),
      ),
      galleryPositions: [],
    });
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');

    await expect(page.locator('.s-galeria .gallery .thumb')).toHaveCount(20);
    await expect(page.locator('.s-galeria .upload')).toContainText('Galeria cheia');
    await expect(page.locator('.s-galeria input[type=file]')).toBeDisabled();
  });
});
