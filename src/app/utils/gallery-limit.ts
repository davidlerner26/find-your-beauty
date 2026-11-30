// The photos of the gallery of a professional are 20 at most (firestore.rules says the same: change both together)
export const MAX_GALLERY_PHOTOS = 20;

// How many photos still fit in a gallery that has `count`
export const galleryRoom = (count: number) => Math.max(0, MAX_GALLERY_PHOTOS - count);

// The files that fit in the gallery (in the order they were chosen) and how many were left out
export const withinGalleryLimit = <T>(files: T[], count: number) => ({
  accepted: files.slice(0, galleryRoom(count)),
  skipped: Math.max(0, files.length - galleryRoom(count)),
});
