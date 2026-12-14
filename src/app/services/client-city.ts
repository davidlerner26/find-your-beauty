import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { areaFromGeocode, areaKey, clientAreaKey, worksIn } from '../models/service-areas';
import { log } from '../utils/log';
import { GoogleMapsLoader } from './google-maps-loader';
import { Professionals } from './professionals';
import { UserLocation } from './user-location';

const CHOSEN_KEY = 'client-city';
const DETECTED_KEY = 'detected-city';

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked: the city is just not remembered
  }
};

// The city whose professionals the client sees. It is the one the client chose; else the one where the position is (reverse
// geocoding, remembered); else the city with the most professionals. Everything that lists professionals uses `published`.
@Injectable({ providedIn: 'root' })
export class ClientCity {
  private readonly professionals = inject(Professionals);
  private readonly location = inject(UserLocation);
  private readonly maps = inject(GoogleMapsLoader);

  private readonly chosen = signal<string | null>(read(CHOSEN_KEY));
  private readonly detected = signal<string | null>(read(DETECTED_KEY));

  // The key of the city (null while there are no professionals)
  readonly key = computed(() =>
    clientAreaKey(this.professionals.published(), [this.chosen(), this.detected()]),
  );
  // The published professionals that work in that city
  readonly published = computed(() => {
    const key = this.key();
    return key ? this.professionals.published().filter((p) => worksIn(p, key)) : [];
  });

  constructor() {
    // Where the client is gives the city, unless the client already chose one
    effect(() => {
      const position = this.location.position();
      if (position && !this.chosen() && environment.googleMapsApiKey) void this.detect(position);
    });
  }

  choose(key: string) {
    this.chosen.set(key);
    write(CHOSEN_KEY, key);
  }

  private detectedFor = '';

  private async detect(position: { lat: number; lng: number }) {
    // One reading for each place (rounded to about a kilometer), not one for each change of the signal
    const spot = `${position.lat.toFixed(2)},${position.lng.toFixed(2)}`;
    if (this.detectedFor === spot) return;
    this.detectedFor = spot;
    try {
      await this.maps.load();
      const { results } = await new google.maps.Geocoder().geocode({ location: position });
      const area = results.map((r) => areaFromGeocode(r.address_components)).find((a) => !!a);
      if (!area) return;
      this.detected.set(areaKey(area));
      write(DETECTED_KEY, areaKey(area));
    } catch (error) {
      log.error('Could not find the city of the client', error);
    }
  }
}
