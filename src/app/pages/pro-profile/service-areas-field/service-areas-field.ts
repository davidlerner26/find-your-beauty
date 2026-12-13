import { Component, computed, input, model, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import {
  addArea,
  areaLabel,
  matchingCities,
  removeArea,
  ServiceArea,
  STATES,
} from '../../../models/service-areas';
import { T } from '../../../utils/texts';
import { log } from '../../../utils/log';

// The states and cities where the professional works: the ones chosen show as chips, and a state plus a city
// from the list of the state adds one more.
@Component({
  selector: 'app-service-areas-field',
  imports: [FormsModule, MatIconModule],
  templateUrl: './service-areas-field.html',
  styleUrl: './service-areas-field.scss',
})
export class ServiceAreasField {
  readonly areas = model<ServiceArea[]>([]);
  // Show that at least one is needed (after the first try to send)
  readonly tried = input(false);

  protected readonly states = STATES;
  protected readonly label = areaLabel;
  protected removeText = (area: ServiceArea) => T.removeArea(areaLabel(area));
  protected readonly state = signal('');
  protected readonly text = signal('');
  protected readonly open = signal(false);
  private readonly cities = signal<string[]>([]);
  private loadedState = '';

  protected readonly suggestions = computed(() =>
    this.state() ? matchingCities(this.cities(), this.text()) : [],
  );

  protected async onState(code: string) {
    this.state.set(code);
    this.text.set('');
    this.cities.set([]);
    this.loadedState = code;
    if (!code) return;
    try {
      // The list of the 5,570 cities is big: it is only read when a state is chosen
      const { CITIES } = await import('../../../models/cities');
      if (this.loadedState === code) this.cities.set(CITIES[code] ?? []);
    } catch (error) {
      log.error('Failed to load the cities', error);
    }
  }

  protected onText(value: string) {
    this.text.set(value);
    this.open.set(true);
  }

  protected choose(city: string) {
    this.areas.update((areas) => addArea(areas, { state: this.state(), city }));
    this.text.set('');
    this.open.set(false);
  }

  protected remove(area: ServiceArea) {
    this.areas.update((areas) => removeArea(areas, area));
  }

  // Enter adds the city when the typed text leaves only one option (or is exactly one of them)
  protected onEnter(event: Event) {
    event.preventDefault();
    const [first] = this.suggestions();
    if (first && this.text().trim()) this.choose(first);
  }

  protected close() {
    this.open.set(false);
  }
}
