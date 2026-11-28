import { isPro, photoPositions } from './professional';

describe('isPro', () => {
  it('is only for an active subscription', () => {
    expect(isPro({ pro: true })).toBe(true);
    expect(isPro({ pro: false })).toBe(false);
  });

  it('is not for a profile that has no value: they came before the Pro subscription', () => {
    expect(isPro({})).toBe(false);
  });
});

describe('photoPositions', () => {
  const profile = { x: 10, y: 20 };

  it('is the position of each photo of the gallery, in its order', () => {
    expect(
      photoPositions({
        gallery: ['a', 'b', 'c'],
        imagePosition: profile,
        galleryPositions: [
          { x: 70, y: 30 },
          { x: 5, y: 95 },
          { x: 40, y: 60 },
        ],
      }),
    ).toEqual([
      { x: 70, y: 30 },
      { x: 5, y: 95 },
      { x: 40, y: 60 },
    ]);
  });

  it('is the position of the profile photo when there is no gallery: it is the only photo then', () => {
    expect(
      photoPositions({ gallery: [], imagePosition: profile, galleryPositions: [{ x: 1, y: 1 }] }),
    ).toEqual([profile]);
  });

  it('centers (undefined) a photo that has no position', () => {
    expect(photoPositions({ gallery: ['a', 'b'], galleryPositions: [{ x: 70, y: 30 }] })).toEqual([
      { x: 70, y: 30 },
      undefined,
    ]);
  });

  it('reads the position of the first photo from when only that one could be adjusted', () => {
    expect(photoPositions({ gallery: ['a', 'b'], galleryPosition: { x: 80, y: 30 } })).toEqual([
      { x: 80, y: 30 },
      undefined,
    ]);
  });
});
