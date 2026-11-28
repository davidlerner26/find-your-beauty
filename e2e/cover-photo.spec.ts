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

const previews = (page: import('@playwright/test').Page) => ({
  card: page.locator('.s-card .m-card .m-frame img'),
  hero: page.locator('.s-detail .m-detail-hero .m-frame img'),
});

test.describe('the photos of the gallery: the cards and the top of the page', () => {
  test('the form shows the profile photo as it looks in the messages, the bookings and the favorites, with nothing to adjust', async ({
    page,
  }) => {
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');

    const profile = page.locator('.s-foto');
    await expect(profile.locator('app-photo-positioner')).toHaveCount(0);
    await expect(profile.getByText('Arraste para ajustar')).toHaveCount(0);
    await expect(profile.locator('.looks img')).toHaveCount(3);
    for (const place of ['Mensagens', 'Agendamentos', 'Favoritos']) {
      await expect(profile.getByText(place, { exact: true })).toBeVisible();
    }
  });

  test('the gallery has no separate card to adjust the photo: it is adjusted in the card and in the top of the page', async ({
    page,
  }) => {
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');
    const gallery = page.locator('.s-galeria');

    await expect(gallery.locator('app-photo-positioner')).toHaveCount(0);
    await expect(page.locator('.s-card').getByText('Card', { exact: true })).toBeVisible();
    await expect(
      page.locator('.s-detail').getByText('Detalhe de profissional', { exact: true }),
    ).toBeVisible();
    // Each photo shows its own crop, in both
    const { card, hero } = previews(page);
    await expect(card).toHaveAttribute('style', /object-position: 80% 30%/);
    await expect(hero).toHaveAttribute('style', /object-position: 80% 30%/);
  });

  test('the arrows go through the photos, and the card and the top of the page go together', async ({
    page,
  }) => {
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');
    const { card, hero } = previews(page);
    const first = picture('#c98b9e');
    const second = picture('#8ab4c9');
    await expect(card).toHaveAttribute('src', first);
    await expect(hero).toHaveAttribute('src', first);

    // The arrow of the card moves the top of the page too
    await page.locator('.s-card .m-card').getByRole('button', { name: 'Próxima foto' }).click();
    await expect(card).toHaveAttribute('src', second);
    await expect(hero).toHaveAttribute('src', second);
    await expect(card).toHaveAttribute('style', /object-position: 20% 70%/);

    // And the arrow of the top of the page moves the card
    await page
      .locator('.s-detail .m-detail-hero')
      .getByRole('button', { name: 'Foto anterior' })
      .click();
    await expect(card).toHaveAttribute('src', first);
    await expect(hero).toHaveAttribute('src', first);

    // After the last one, back to the first
    await page.locator('.s-card .m-card').getByRole('button', { name: 'Foto anterior' }).click();
    await expect(card).toHaveAttribute('src', second);
  });

  test('every photo can be framed, in the card or in the top of the page, and it is saved', async ({
    page,
    browser,
    baseURL,
  }) => {
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');
    const { card, hero } = previews(page);
    // Saving unpublishes an incomplete profile (the seed has no CPF), and an unpublished one is not in the search
    await page.getByPlaceholder('000.000.000-00').fill('529.982.247-25');

    // The first photo: the arrows of the keyboard on the card move the crop of both
    await page.locator('.s-card .m-card .m-frame').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(card).toHaveAttribute('style', /object-position: 85% 30%/);
    await expect(hero).toHaveAttribute('style', /object-position: 85% 30%/);

    // The second photo, framed in the top of the page
    await page
      .locator('.s-detail .m-detail-hero')
      .getByRole('button', { name: 'Próxima foto' })
      .click();
    await page.locator('.s-detail .m-detail-hero .m-frame').focus();
    await page.keyboard.press('ArrowDown');
    await expect(hero).toHaveAttribute('style', /object-position: 20% 65%/);
    await expect(card).toHaveAttribute('style', /object-position: 20% 65%/);

    // Saved by itself: the cards show each photo with its crop (the page is read again until the last change is there)
    await expect(page.getByText('Alterações salvas').first()).toBeVisible();
    // A professional is taken to the agenda when she opens the search: a visitor looks at it
    const visitor = await browser.newContext({ baseURL });
    const search = await visitor.newPage();
    await expect(async () => {
      await search.goto('/busca');
      const slides = search.locator('a.result', { hasText: PRO.name }).locator('.slide img');
      await expect(slides.nth(0)).toHaveAttribute('style', /object-position: 85% 30%/, {
        timeout: 2000,
      });
      await expect(slides.nth(1)).toHaveAttribute('style', /object-position: 20% 65%/, {
        timeout: 2000,
      });
    }).toPass({ timeout: 20_000 });
    await visitor.close();
  });

  test('dragging the photo with the mouse frames it', async ({ page }) => {
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');
    const frame = page.locator('.s-card .m-card .m-frame');
    const { card } = previews(page);
    // The mouse only reaches what is on the screen
    await frame.scrollIntoViewIfNeeded();
    const box = (await frame.boundingBox())!;
    await expect(card).toHaveAttribute('style', /object-position: 80% 30%/);

    // Up: shows more of the bottom of the photo
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 30, { steps: 5 });
    await page.mouse.up();

    await expect(card).not.toHaveAttribute('style', /object-position: 80% 30%/);
    const style = (await card.getAttribute('style'))!;
    expect(Number(/object-position: [\d.]+% ([\d.]+)%/.exec(style)![1])).toBeGreaterThan(30);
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
  }) => {
    await signIn(page, PRO.email, 'professional');
    await page.goto('/pro/perfil');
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

    // Swapped, and the preview follows the photo that was moved (with its own crop)
    await expect.poll(sources).toEqual([second, first]);
    const { card } = previews(page);
    await expect(card).toHaveAttribute('src', first);
    await expect(card).toHaveAttribute('style', /object-position: 80% 30%/);

    // It is saved: still in this order after a reload, and the second photo keeps its crop
    await expect(page.getByText('Alterações salvas').first()).toBeVisible();
    await page.reload();
    await expect(thumbs).toHaveCount(2);
    await expect.poll(sources).toEqual([second, first]);
    await expect(card).toHaveAttribute('src', second);
    await expect(card).toHaveAttribute('style', /object-position: 20% 70%/);
  });
});
