import { MatIconModule } from '@angular/material/icon';
import { Component, model, input, signal } from '@angular/core';
import { ImagePosition } from '../../models/professional';
import { FocusPipe } from '../../utils/focus.pipe';
import { dragPosition, keyPosition } from '../../utils/photo-drag';

// How the photo shows after it is cropped
export type PositionerPreview = 'circle' | 'card' | 'strip';

// Drag the photo inside the frame to choose which part of it shows when it is cropped
@Component({
  selector: 'app-photo-positioner',
  imports: [FocusPipe, MatIconModule],
  templateUrl: './photo-positioner.html',
  styleUrl: './photo-positioner.scss',
})
export class PhotoPositioner {
  readonly src = input.required<string>();
  readonly position = model<ImagePosition>({ x: 50, y: 50 });
  // The crops shown under the frame: the round one (messages, favorites), the card and the top of the page
  readonly previews = input<PositionerPreview[]>(['circle', 'card', 'strip']);
  // A round frame, for a photo that is shown as a circle (the crop is what shows inside the circle)
  readonly round = input(false);

  protected readonly dragging = signal(false);
  private last: { x: number; y: number } | null = null;

  protected onDown(event: PointerEvent) {
    this.last = { x: event.clientX, y: event.clientY };
    this.dragging.set(true);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  protected onMove(event: PointerEvent, image: HTMLImageElement) {
    if (!this.last) return;

    const dx = event.clientX - this.last.x;
    const dy = event.clientY - this.last.y;
    this.last = { x: event.clientX, y: event.clientY };

    const frame = event.currentTarget as HTMLElement;
    this.position.set(
      dragPosition(
        this.position(),
        dx,
        dy,
        { width: frame.clientWidth, height: frame.clientHeight },
        { width: image.naturalWidth, height: image.naturalHeight },
      ),
    );
  }

  protected onUp() {
    this.last = null;
    this.dragging.set(false);
  }

  protected onKey(event: KeyboardEvent) {
    const moved = keyPosition(this.position(), event.key);
    if (moved) {
      event.preventDefault();
      this.position.set(moved);
    }
  }

  protected reset() {
    this.position.set({ x: 50, y: 50 });
  }
}
