import { galleryRoom, MAX_GALLERY_PHOTOS, withinGalleryLimit } from './gallery-limit';

describe('gallery limit', () => {
  it('is 20 photos', () => {
    expect(MAX_GALLERY_PHOTOS).toBe(20);
  });

  it('says how many photos still fit', () => {
    expect(galleryRoom(0)).toBe(20);
    expect(galleryRoom(19)).toBe(1);
    expect(galleryRoom(20)).toBe(0);
    // A gallery that was already bigger has no room, and the room is never negative
    expect(galleryRoom(25)).toBe(0);
  });

  it('keeps the first files that fit and counts the others', () => {
    const files = ['a', 'b', 'c', 'd'];
    expect(withinGalleryLimit(files, 0)).toEqual({ accepted: files, skipped: 0 });
    expect(withinGalleryLimit(files, 18)).toEqual({ accepted: ['a', 'b'], skipped: 2 });
    expect(withinGalleryLimit(files, 20)).toEqual({ accepted: [], skipped: 4 });
  });
});
