import { ImagePosition } from '../models/professional';

const clamp = (value: number) => Math.min(100, Math.max(0, value));

export const CENTER: ImagePosition = { x: 50, y: 50 };

type Size = { width: number; height: number };

// The position of a photo after it was dragged `dx`, `dy` pixels inside its frame. A photo that is cropped (`object-fit: cover`)
// can only move by what sticks out of the frame, so that is the distance that goes from 0% to 100%.
export const dragPosition = (
  position: ImagePosition,
  dx: number,
  dy: number,
  frame: Size,
  photo: Size,
): ImagePosition => {
  if (!photo.width || !photo.height) return position;
  const scale = Math.max(frame.width / photo.width, frame.height / photo.height);
  const overflowX = photo.width * scale - frame.width;
  const overflowY = photo.height * scale - frame.height;
  return {
    // Dragging the photo to the right shows more of its left side, hence the minus
    x: overflowX > 1 ? clamp(position.x - (dx / overflowX) * 100) : position.x,
    y: overflowY > 1 ? clamp(position.y - (dy / overflowY) * 100) : position.y,
  };
};

// The arrows of the keyboard move the photo in steps (5%), in the direction of the arrow
export const keyPosition = (
  position: ImagePosition,
  key: string,
  step = 5,
): ImagePosition | null => {
  const { x, y } = position;
  const moves: Record<string, ImagePosition> = {
    ArrowLeft: { x: clamp(x + step), y },
    ArrowRight: { x: clamp(x - step), y },
    ArrowUp: { x, y: clamp(y + step) },
    ArrowDown: { x, y: clamp(y - step) },
  };
  return moves[key] ?? null;
};
