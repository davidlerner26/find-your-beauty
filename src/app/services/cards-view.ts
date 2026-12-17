import { Injectable, signal } from '@angular/core';

export type CardsViewMode = 'list' | 'carousel';

const KEY = 'cards-view';

const read = (): CardsViewMode => {
  try {
    return localStorage.getItem(KEY) === 'carousel' ? 'carousel' : 'list';
  } catch {
    return 'list';
  }
};

// How the cards of the professionals are shown (one under the other, or a carousel). The client's choice is remembered and is
// the same on the home and on the search screen.
@Injectable({ providedIn: 'root' })
export class CardsView {
  private readonly current = signal<CardsViewMode>(read());
  readonly mode = this.current.asReadonly();

  set(mode: CardsViewMode) {
    this.current.set(mode);
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      // Storage can be blocked: the choice is just not remembered
    }
  }
}
