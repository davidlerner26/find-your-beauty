import { Component, model, output } from '@angular/core';
import { PlaceDraft } from '../../../utils/work-places';
import { AddressField, NO_POSITION } from '../address-field/address-field';

// The addresses a professional works at besides the first one
@Component({
  selector: 'app-more-addresses-field',
  imports: [AddressField],
  templateUrl: './more-addresses-field.html',
  styleUrl: './more-addresses-field.scss',
})
export class MoreAddressesField {
  readonly places = model<PlaceDraft[]>([]);
  // A suggestion was chosen (the address brings its state and city), or an address was removed
  readonly chosen = output<string>();
  readonly removed = output<void>();

  protected add() {
    this.places.update((places) => [
      ...places,
      { address: '', position: NO_POSITION, confirmed: false },
    ]);
  }

  protected remove(index: number) {
    this.places.update((places) => places.filter((_, i) => i !== index));
    this.removed.emit();
  }

  protected change(index: number, part: Partial<PlaceDraft>) {
    this.places.update((places) =>
      places.map((place, i) => (i === index ? { ...place, ...part } : place)),
    );
  }

  protected confirm(index: number, confirmed: boolean) {
    this.change(index, { confirmed });
    if (confirmed) this.chosen.emit(this.places()[index].address);
  }
}
