import { placesOf } from '../../utils/work-places';
import { computed, inject } from '@angular/core';
import { patchState, signalStore, withComputed, withMethods, withState } from '@ngrx/signals';
import { ClientCity } from '../../services/client-city';
import { Professionals } from '../../services/professionals';
import { UserLocation } from '../../services/user-location';
import { areasWith } from '../../models/service-areas';
import { proSubscriptionEnabled } from '../../utils/features';
import {
  countFilters,
  Filters,
  neighborhoodsWith,
  noFilters,
  normalize,
  search,
  suggestions,
} from './search-filter';

const RECENTS_KEY = 'recent-searches';
const MAX_RECENTS = 5;

const readRecents = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]');
  } catch {
    return [];
  }
};

const writeRecents = (recents: string[]) => {
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(recents));
  } catch {
    // Storage can be blocked: recents just won't survive a reload
  }
};

type SearchState = {
  // The text being searched for
  term: string;
  // The filters of the last "Mostrar resultados"
  applied: Filters;
  recents: string[];
};

// What the search screen knows: the text, the applied filters, the recent searches and the results they give.
// The filter sheet keeps its own draft in the screen: it only reaches the store when it is applied.
export const SearchStore = signalStore(
  withState<SearchState>(() => ({ term: '', applied: noFilters(), recents: readRecents() })),
  withComputed(
    (
      { term, applied },
      professionals = inject(Professionals),
      location = inject(UserLocation),
      city = inject(ClientCity),
    ) => {
      // Only the professionals of the city of the client
      const local = city.published;
      const userPosition = computed(() => location.position());
      const allTags = computed(() => [
        ...new Set(local().flatMap((professional) => professional.tags)),
      ]);
      const activeFilterCount = computed(() => countFilters(applied()));

      return {
        userPosition,
        // Tags that exist in the catalog, for the chips
        allTags,
        popular: computed(() => allTags().slice(0, 6)),
        // Only the neighborhoods where there is a professional
        neighborhoods: computed(() =>
          neighborhoodsWith(
            local()
              .flatMap(placesOf)
              .map((place) => place.address),
          ),
        ),
        // Only the cities where there is a professional
        areas: computed(() => areasWith(professionals.published())),
        // The city that is shown
        areaKey: city.key,
        activeFilterCount,
        searching: computed(() => !!term().trim() || activeFilterCount() > 0),
        results: computed(() =>
          search(local(), term(), applied(), userPosition(), proSubscriptionEnabled()),
        ),
        suggestions: computed(() => suggestions(local(), userPosition())),
      };
    },
  ),
  withMethods((store, city = inject(ClientCity)) => ({
    setTerm(term: string) {
      patchState(store, { term });
    },

    // The text was sent (enter, a recent, a chip): it is searched and remembered
    submitTerm(text: string) {
      const term = text.trim();
      patchState(store, { term });
      if (!term) return;

      const recents = [
        term,
        ...store.recents().filter((recent) => normalize(recent) !== normalize(term)),
      ].slice(0, MAX_RECENTS);
      patchState(store, { recents });
      writeRecents(recents);
    },

    removeRecent(recent: string) {
      const recents = store.recents().filter((r) => r !== recent);
      patchState(store, { recents });
      writeRecents(recents);
    },

    clearRecents() {
      patchState(store, { recents: [] });
      writeRecents([]);
    },

    applyFilters(filters: Filters) {
      // The city is not a filter: it is the city of the client, and it is remembered
      if (filters.area) city.choose(filters.area);
      patchState(store, { applied: { ...filters, area: null, tags: [...filters.tags] } });
    },
  })),
);
