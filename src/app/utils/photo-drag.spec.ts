import { CENTER, dragPosition, keyPosition } from './photo-drag';

describe('dragPosition', () => {
  // A photo of 400x200 in a frame of 100x100: it is cropped on the sides (it shows 100 of its 200 scaled width)
  const frame = { width: 100, height: 100 };
  const photo = { width: 400, height: 200 };

  it('moves along the part of the photo that sticks out of the frame', () => {
    // Scaled to 200x100: 100px stick out sideways, so dragging 50px to the left goes from 50% to 100%
    expect(dragPosition(CENTER, -50, 0, frame, photo)).toEqual({ x: 100, y: 50 });
    expect(dragPosition(CENTER, 50, 0, frame, photo)).toEqual({ x: 0, y: 50 });
  });

  it('does not move on the side where the photo has no spare part', () => {
    expect(dragPosition(CENTER, 0, 40, frame, photo)).toEqual(CENTER);
  });

  it('stays between 0% and 100%', () => {
    expect(dragPosition({ x: 90, y: 50 }, -500, 0, frame, photo).x).toBe(100);
    expect(dragPosition({ x: 10, y: 50 }, 500, 0, frame, photo).x).toBe(0);
  });

  it('keeps the position of a photo that has no size yet (not loaded)', () => {
    expect(dragPosition(CENTER, 30, 30, frame, { width: 0, height: 0 })).toEqual(CENTER);
  });
});

describe('keyPosition', () => {
  it('moves the photo in steps in the direction of the arrow', () => {
    expect(keyPosition(CENTER, 'ArrowLeft')).toEqual({ x: 55, y: 50 });
    expect(keyPosition(CENTER, 'ArrowRight')).toEqual({ x: 45, y: 50 });
    expect(keyPosition(CENTER, 'ArrowUp')).toEqual({ x: 50, y: 55 });
    expect(keyPosition(CENTER, 'ArrowDown')).toEqual({ x: 50, y: 45 });
  });

  it('stays inside, and ignores the other keys', () => {
    expect(keyPosition({ x: 98, y: 0 }, 'ArrowLeft')).toEqual({ x: 100, y: 0 });
    expect(keyPosition(CENTER, 'Enter')).toBeNull();
  });
});
