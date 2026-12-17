import { mapPlaces, nearestPlace, placesOf } from '../../utils/work-places';
import { ArtistDetails } from '../artist-details/artist-details';
import { ClientCity } from '../../services/client-city';
import { areasWith } from '../../models/service-areas';
import { ChipsRow } from '../../components/chips-row/chips-row';
import { FilterSheet } from '../../components/filter-sheet/filter-sheet';
import {
  countFilters,
  Filters,
  neighborhoodsWith,
  noFilters,
  search,
} from '../search/search-filter';
import { wideScreen } from '../../utils/screen';
import { CarouselArrows } from '../../components/carousel-arrows/carousel-arrows';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import { FocusPipe } from '../../utils/focus.pipe';
import { ReviewsLabelPipe } from '../../utils/reviews-label.pipe';
import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  computed,
  effect,
  ElementRef,
  input,
  OnInit,
  signal,
  inject,
  viewChild,
} from '@angular/core';
import { GoogleMap, MapCircle, MapMarker } from '@angular/google-maps';
import { Spinner } from '../../components/spinner/spinner';
import { Favorites } from '../../services/favorites';
import { Feedback } from '../../services/feedback';
import { GoogleMapsLoader } from '../../services/google-maps-loader';
import { Professionals } from '../../services/professionals';
import { LocationPrompt } from '../../components/location-prompt/location-prompt';
import { UserLocation } from '../../services/user-location';
import {
  photoPositions,
  hasLocation,
  categoryOfService,
  SERVICE_NAMES,
  ServiceCategory,
  servicePartsOf,
  shortLocationLabel,
} from '../../models/professional';
import { distanceKm, formatDistance } from '../../utils/geo';
import { nearbyOrder } from '../../utils/nearby';
import { environment } from '../../../environments/environment';
import { INTL_LOCALE } from '../../utils/locale';
import { dotsWindow } from '../../utils/photo-dots';
import { T } from '../../utils/texts';
import { CatalogPipe } from '../../utils/catalog.pipe';
import { log } from '../../utils/log';
import { proSubscriptionEnabled } from '../../utils/features';
import { ProBadge } from '../../components/pro-badge/pro-badge';
import { PATHS } from '../../utils/paths';
import { DialogFocus } from '../../utils/dialog.directive';

const pin = (color: string) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="52" viewBox="0 0 40 52"><path d="M20 0C9 0 0 9 0 20c0 15 20 32 20 32s20-17 20-32C40 9 31 0 20 0z" fill="${color}"/><circle cx="20" cy="20" r="7" fill="#fff"/></svg>`,
  );

// Survives leaving the page: coming back from a professional's page keeps its card selected
let lastSelectedId: string | null = null;

@Component({
  selector: 'app-explore',
  imports: [
    DialogFocus,
    FilterSheet,
    ProBadge,
    ArtistDetails,
    CarouselArrows,
    ChipsRow,
    CatalogPipe,
    ReviewsLabelPipe,
    NgTemplateOutlet,
    FocusPipe,
    GoogleMap,
    MapMarker,
    MapCircle,
    LocationPrompt,
    Spinner,
    MatIconModule,
  ],
  templateUrl: './explore.html',
  styleUrl: './explore.scss',
})
export class Explore implements OnInit {
  private readonly loader = inject(GoogleMapsLoader);
  protected readonly professionals = inject(Professionals);
  private readonly userLocation = inject(UserLocation);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly favorites = inject(Favorites);
  private readonly router = inject(Router);
  private readonly feedback = inject(Feedback);
  private readonly city = inject(ClientCity);

  protected readonly t = T;
  protected readonly dotsOf = dotsWindow;
  protected readonly hasKey = !!environment.googleMapsApiKey;
  protected readonly loaded = signal(false);

  protected readonly center = signal<google.maps.LatLngLiteral>({
    lat: -22.9845,
    lng: -43.205,
  });
  protected readonly userPosition = computed(() => this.userLocation.position());
  protected readonly zoom = 14;
  private readonly map = viewChild(GoogleMap);
  protected readonly mapOptions: google.maps.MapOptions = {
    disableDefaultUI: true,
    clickableIcons: false,
  };
  // Where the user is: a soft area, a thin ring inside it and a dot in the middle
  protected readonly circleOptions: google.maps.CircleOptions = {
    strokeWeight: 0,
    fillColor: '#f6d58a',
    fillOpacity: 0.4,
    clickable: false,
  };
  protected readonly ringOptions: google.maps.CircleOptions = {
    strokeColor: '#a87558',
    strokeWeight: 1,
    fillOpacity: 0,
    clickable: false,
  };
  protected readonly dotOptions: google.maps.MarkerOptions = {
    clickable: false,
    zIndex: 1,
    icon: {
      url:
        'data:image/svg+xml;utf8,' +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><circle cx="14" cy="14" r="11" fill="#a87558" stroke="#fff" stroke-width="4"/></svg>',
        ),
      scaledSize: { width: 28, height: 28, equals: () => false } as google.maps.Size,
      anchor: { x: 14, y: 14, equals: () => false } as google.maps.Point,
    },
  };

  protected readonly filters = ['Cabelo', 'Maquiagem'];
  // Tag chosen on the home page (?tag=Cabelo)
  readonly tag = input<string>();
  // Service chosen on the home page (?service=Maquiagem de noiva): its chip comes selected
  readonly service = input<string>();
  // Categories that were selected on the home page (?categories=Maquiagem,Cabelo)
  readonly categories = input<string>();
  // Every chip starts selected, unless a tag came from the home page
  protected readonly activeFilters = signal<string[]>([...this.filters]);
  // The services under the chips of the categories: none chosen means every service
  protected readonly activeServices = signal<string[]>([]);
  protected readonly selected = signal(-1);

  // ----- Wide screens: the filters are in a card on the right (the same as the search), opened by a button. On phones the chips
  // above the list stay.
  protected readonly wide = wideScreen();
  protected readonly filterOpen = signal(false);
  protected readonly applied = signal<Filters>(noFilters());
  // A service that came from the home page (?service=...) is searched in the name and the services of the professionals; it can
  // be dismissed
  protected readonly term = signal('');
  protected readonly filterCount = computed(() => countFilters(this.applied()));
  protected readonly allTags = computed(() => [
    ...new Set(this.city.published().flatMap((professional) => professional.tags)),
  ]);
  protected readonly areas = computed(() => areasWith(this.professionals.published()));
  protected readonly areaKey = this.city.key;
  protected readonly neighborhoods = computed(() =>
    neighborhoodsWith(
      this.city
        .published()
        .flatMap(placesOf)
        .map((place) => place.address),
    ),
  );

  protected applyFilters(filters: Filters) {
    // The city is not a filter: it is the city of the client, and it is remembered
    if (filters.area) this.city.choose(filters.area);
    this.applied.set({ ...filters, area: null });
    this.selected.set(-1);
    this.filterOpen.set(false);
  }

  private restored = false;
  private centeredFallback = false;
  private chipShown = false;
  // The professional the map already went to (the effects below run again when the position of the user arrives or
  // changes, and they must not take the map back from the user)
  private centeredFor: string | null = null;
  // Card photos that finished loading (or failed), so the spinner stops
  protected readonly loadedPhotos = signal<string[]>([]);

  constructor() {
    effect(() => {
      const service = this.service();
      if (!service) return;
      // The categories of the home page stay selected; without them, the one of the service
      const chosen = (this.categories() ?? '')
        .split(',')
        .filter((name) => this.filters.includes(name));
      const category = (Object.keys(SERVICE_NAMES) as ServiceCategory[]).find((key) =>
        SERVICE_NAMES[key].includes(service),
      );
      if (chosen.length) this.activeFilters.set(chosen);
      else if (category) this.activeFilters.set([category]);
      this.activeServices.set([service]);
      // On a wide screen there are no chips: the same choice goes to the filters
      this.term.set(service);
      const tags = chosen.length ? chosen : category ? [category] : [];
      if (tags.length < this.filters.length) this.applied.update((all) => ({ ...all, tags }));
    });

    // The chip of the service that came from the home page is brought into view, once the chips are there
    effect(() => {
      if (!this.service() || !this.serviceTags().length || this.chipShown) return;
      this.chipShown = true;
      setTimeout(
        () =>
          this.host.nativeElement
            .querySelector('.filter.small.active')
            ?.scrollIntoView({ inline: 'center', block: 'nearest' }),
        0,
      );
    });

    effect(() => {
      const tag = this.tag();
      if (tag && this.filters.includes(tag)) {
        this.activeFilters.set([tag]);
        this.applied.update((all) => ({ ...all, tags: [tag] }));
      }
    });

    // The map button of a professional page: selects her pin and goes there
    effect(() => {
      const id = this.focus();
      if (!id) return;
      const index = this.visibleSalons.findIndex((salon) => salon.id === id);
      if (index < 0) return;
      lastSelectedId = id;
      this.restored = true;
      // The index follows the order of the list (by rating), so it is kept up to date; the map only goes there once
      this.selected.set(index);
      this.revealCard(id, index);
      if (this.centeredFor !== 'focus:' + id) {
        this.centeredFor = 'focus:' + id;
        this.centerOnSalon(index);
      }
    });

    // The card of a professional is open: their pin is selected and the map goes there
    effect(() => {
      const id = this.openId();
      if (!id) return;
      const index = this.visibleSalons.findIndex((salon) => salon.id === id);
      if (index < 0) return;
      lastSelectedId = id;
      this.restored = true;
      this.selected.set(index);
      this.revealCard(id, index);
      if (this.centeredFor !== 'open:' + id) {
        this.centeredFor = 'open:' + id;
        this.centerOnSalon(index);
      }
    });

    // Fits the map to the pins of a professional that has more than one address, as soon as the map exists
    effect(() => this.fitWhenReady());

    // Centers the map on the user as soon as the position is known
    effect(() => {
      const position = this.userLocation.position();
      if (position && !this.restored) this.center.set(position);
    });

    // Without the client's position the map is not left in Rio: it goes to the first professional that has a place
    effect(() => {
      if (this.userLocation.position() || this.restored || this.centeredFallback) return;
      const first = this.visibleSalons.find((salon) => salon.located);
      if (!first) return;
      this.centeredFallback = true;
      this.center.set({ ...first.position });
    });

    // Coming back from a professional's page: selects that card again
    effect(() => {
      if (this.restored || !lastSelectedId) return;
      // Wide screens: going to the map (not to a professional) starts with no card selected
      if (window.matchMedia('(min-width: 1024px)').matches && !this.openId() && !this.focus()) {
        lastSelectedId = null;
        return;
      }
      const index = this.visibleSalons.findIndex((salon) => salon.id === lastSelectedId);
      if (index < 0) return;
      this.restored = true;
      this.selected.set(index);
      this.centerOnSalon(index);
      setTimeout(() => this.showCard(index, 'auto'), 0);
    });
  }

  ngOnInit() {
    if (!this.hasKey) return;
    this.loader.load().then(() => this.loaded.set(true));
  }

  // The services offered by the professionals of the list (the ones with an address and the ones that go to the home), in the
  // chosen categories
  protected readonly serviceTags = computed(() => {
    const categories = this.activeFilters();
    const names = new Set<string>();
    for (const salon of this.city.published()) {
      for (const service of salon.services) {
        if (categories.includes(service.category)) names.add(service.name);
        // The halves of a combo are services of makeup and of hair too
        for (const part of servicePartsOf(service.name)) {
          if (part !== service.name && categories.includes(categoryOfService(part)))
            names.add(part);
        }
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b, INTL_LOCALE));
  });

  protected toggleService(name: string) {
    this.activeServices.update((all) =>
      all.includes(name) ? all.filter((n) => n !== name) : [...all, name],
    );
    this.selected.set(-1);
  }

  protected get visibleSalons() {
    const wide = this.wide();
    const active = this.activeFilters();
    const services = this.activeServices().filter((name) => this.serviceTags().includes(name));
    const user = this.userPosition();

    // The chips are for phones (on a wide screen the filters are the ones of the card)
    const chosen = this.city
      .published()
      // With every chip selected nothing is filtered out, even professionals with other tags
      .filter(
        (salon) =>
          wide ||
          active.length === this.filters.length ||
          salon.tags.some((tag) => active.includes(tag)),
      )
      // A service chosen under the chips: only who offers one of them
      .filter(
        (salon) =>
          wide ||
          !services.length ||
          salon.services.some((service) =>
            servicePartsOf(service.name).some((part) => services.includes(part)),
          ),
      );

    // The filters of the search (day, neighborhood, place, rating, distance, order...). Without an order chosen: the best rating.
    const filters = wide ? this.applied() : noFilters();
    const found = search(chosen, wide ? this.term() : '', filters, user);
    const ordered = filters.sort ? found : [...found].sort((a, b) => b.rating - a.rating);

    // Everybody that passes is in the list. The ones that only go to the home have no place: no pin on the map, no distance.
    const salons = ordered.map((card) => {
      const salon = this.professionals.byId(card.id)!;
      const located = hasLocation(salon);
      // With more than one address, the pin and the card are the closest one
      const place = nearestPlace(salon, user);
      return {
        ...salon,
        located,
        position: place.position,
        // Every address is a pin (the closest one is the one of the card)
        pins: mapPlaces(salon).length
          ? mapPlaces(salon).map((item) => item.position)
          : [place.position],
        address: shortLocationLabel({ ...salon, address: place.address }),
        // Work photos (the profile photo when there is no gallery)
        photos: salon.gallery.length ? salon.gallery : [salon.image],
        positions: photoPositions(salon),
        distance: user && located ? formatDistance(distanceKm(user, place.position)) : null,
        km: user && located ? distanceKm(user, place.position) : null,
        distanceKm: user && located ? distanceKm(user, place.position) : null,
      };
    });
    // Without an order chosen: the near ones, the ones that go to the home, the far ones (as on the home)
    return filters.sort ? salons : nearbyOrder(salons);
  }

  // The list of the round button shows the same professionals, in the same order, as the carousel (the pins are only for the
  // ones with an address)
  protected get nearbySalons() {
    return this.visibleSalons;
  }

  protected readonly listOpen = signal(false);

  // Photo being shown in each card (for the dots under the image)
  protected readonly photoIndex = signal<Record<string, number | undefined>>({});

  protected onPhotosScroll(event: Event, id: string) {
    const strip = event.target as HTMLElement;
    const index = Math.round(strip.scrollLeft / strip.clientWidth);
    if ((this.photoIndex()[id] ?? 0) !== index)
      this.photoIndex.update((all) => ({ ...all, [id]: index }));
  }
  protected readonly closing = signal(false);

  // The list slides down and the backdrop fades, then it leaves the page
  protected closeList() {
    if (this.closing()) return;
    this.closing.set(true);
    this.sheetOffset.set(window.innerHeight);
    setTimeout(() => {
      this.listOpen.set(false);
      this.closing.set(false);
      this.sheetOffset.set(0);
    }, 300);
  }

  // Finger of the carousel: pulling a card up opens the list
  protected carouselStart: { x: number; y: number } | null = null;

  protected onCarouselDown(event: PointerEvent) {
    this.carouselStart = { x: event.clientX, y: event.clientY };
  }

  protected onCarouselMove(event: PointerEvent) {
    const start = this.carouselStart;
    if (!start) return;

    const up = start.y - event.clientY;
    const sideways = Math.abs(event.clientX - start.x);
    // A clear pull upward, more up than sideways (sideways is for the photos and the cards)
    if (up > 50 && up > sideways * 1.5) {
      this.carouselStart = null;
      this.listOpen.set(true);
    }
  }

  // Dragging the bar of the list down: how far the list went and where the finger started
  protected readonly sheetOffset = signal(0);
  protected readonly dragStart = signal<number | null>(null);

  protected onGripDown(event: PointerEvent) {
    this.dragStart.set(event.clientY);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  protected onGripMove(event: PointerEvent) {
    const start = this.dragStart();
    if (start === null) return;
    this.sheetOffset.set(Math.max(0, event.clientY - start));
  }

  protected onGripUp() {
    if (this.dragStart() === null) return;

    const moved = this.sheetOffset();
    this.dragStart.set(null);
    this.sheetOffset.set(0);
    // A tap or a pull of more than 100px closes the list; a shorter pull brings it back
    if (moved < 5 || moved > 100) this.closeList();
  }

  // The heart sits inside a card that is a link: it must not open the page
  protected toggleFavorite(event: Event, id: string) {
    event.stopPropagation();
    this.favorites.toggle(id).catch((error) => log.error('Failed to update favorite', error));
  }

  protected photoLoaded(url: string) {
    this.loadedPhotos.update((urls) => (urls.includes(url) ? urls : [...urls, url]));
  }

  // At least one chip always stays selected
  protected toggleFilter(filter: string) {
    this.activeFilters.update((filters) => {
      if (!filters.includes(filter)) return [...filters, filter];
      return filters.length > 1 ? filters.filter((f) => f !== filter) : filters;
    });
    this.selected.set(-1);
  }

  // The pin on the map: wide screens open the page of the professional (the card); phones select the card in the carousel
  protected onPin(index: number, id: string) {
    if (window.matchMedia('(min-width: 1024px)').matches) this.openSalon(index, id);
    else this.selectSalon(index);
  }

  protected selectSalon(index: number) {
    this.selected.set(index);
    lastSelectedId = this.visibleSalons[index].id;
    this.centerOnSalon(index);
    this.showCard(index, 'smooth');
  }

  // The professional whose page is a card over the map (wide screens: the route /explorar/:id)
  readonly openId = input<string>();
  // Coming from the map button of a professional page (?focus=id): the map goes to her pin
  readonly focus = input<string>();
  protected readonly floatingId = computed(() => this.openId() ?? null);

  // Closing the card goes back to the map
  // Takes the map to the pin of the professional (a new object, so it moves even if the map was dragged away)
  protected centerOn(id: string) {
    const index = this.visibleSalons.findIndex((item) => item.id === id);
    if (index >= 0) this.centerOnSalon(index);
  }

  protected closeFloating(event?: Event) {
    event?.stopPropagation();
    // Nothing stays selected (the map screen is rebuilt, so the memory of the last card is cleared too)
    lastSelectedId = null;
    this.selected.set(-1);
    this.router.navigate([PATHS.explore]);
  }

  // First tap on a carousel card selects it; tapping the selected card (or any card of the list) opens the page
  // Enter on the card itself opens it (Enter on the heart inside it keeps being the heart's)
  protected onCardKey(event: Event, index: number, id: string) {
    if (event.target === event.currentTarget) this.openSalon(index, id);
  }

  protected openSalon(index: number, id: string) {
    // Wide screens: the page of the professional is a card over the map
    if (window.matchMedia('(min-width: 1024px)').matches) {
      lastSelectedId = id;
      this.router.navigate([PATHS.professional(id)]);
      return;
    }
    if (index >= 0 && index !== this.selected()) {
      this.selectSalon(index);
      return;
    }
    lastSelectedId = id;
    this.router.navigate([PATHS.professional(id)]);
  }

  // Brings the salon's card into view: in the carousel on phones, in the middle of the list on wide screens
  private showCard(index: number, behavior: ScrollBehavior) {
    const wide = window.matchMedia('(min-width: 1024px)').matches;
    this.host.nativeElement
      .querySelectorAll('.results .offer')
      [index]?.scrollIntoView({ behavior, inline: 'center', block: wide ? 'center' : 'nearest' });
  }

  // Takes the map to a professional. One that only goes to the client's home has nothing to find on the map: the map goes to
  // where the client is, and a small house appears over the location (see `atHome`). Without the position, it is asked for.
  private centerOnSalon(index: number) {
    const salon = this.visibleSalons[index];
    if (!salon) return;
    if (salon.located) {
      this.showPins(salon.pins);
      return;
    }
    const user = this.userLocation.position();
    if (user) this.center.set({ ...user });
    else void this.locateMe();
  }

  // The map shows all the pins of a professional: one pin is centered, more than one are fitted in the screen. The map may not
  // exist yet (a refresh, or coming from another screen): the pins wait in `fitPins` until it does.
  private readonly fitPins = signal<google.maps.LatLngLiteral[] | null>(null);

  private showPins(pins: google.maps.LatLngLiteral[]) {
    if (pins.length < 2) {
      this.fitPins.set(null);
      this.center.set({ ...pins[0] });
      return;
    }
    // A new array every time, so asking again fits again
    this.fitPins.set([...pins]);
  }

  private fitWhenReady() {
    const pins = this.fitPins();
    const map = this.map();
    if (!pins || !map) return;
    // The map of Google is made a moment after the component: wait for it
    if (!map.googleMap) {
      setTimeout(() => this.fitPins.set([...pins]), 50);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    pins.forEach((pin) => bounds.extend(pin));
    this.fitPins.set(null);
    map.fitBounds(bounds, 90);
  }

  // The id of the selected professional (none: null). The cards of the list are marked by it, not by their position: the list
  // of the button has no position of its own, and "no one selected" (-1) must not be the position of any card.
  protected get selectedId() {
    return this.visibleSalons[this.selected()]?.id ?? null;
  }

  // The selected professional only goes to the client's home
  protected get atHome() {
    const salon = this.visibleSalons[this.selected()];
    return !!salon && !salon.located;
  }

  // One key per selected professional that goes to the home: a new selection makes the house appear again
  protected get houseKeys() {
    return this.atHome ? [this.visibleSalons[this.selected()].id] : [];
  }

  // The house on the location of the client, in the middle of the soft area (in the place of the ring and the dot)
  protected readonly houseIcon: google.maps.Icon = {
    url:
      'data:image/svg+xml;utf8,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 24 24"><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" fill="#a87558" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>',
      ),
    scaledSize: { width: 44, height: 44, equals: () => false } as google.maps.Size,
    anchor: { x: 22, y: 22, equals: () => false } as google.maps.Point,
  };

  private houseMarkerOptions?: google.maps.MarkerOptions;

  // The house drops onto the map (the animation of the marker). The object is made once: a new one at every check would play
  // the animation again.
  protected houseOptions() {
    return (this.houseMarkerOptions ??= {
      clickable: false,
      zIndex: 3,
      animation: google.maps.Animation.DROP,
    });
  }

  // The professional of the page (or of the map button) is selected in the list, which is scrolled to show it in
  // the middle. The index changes when the order of the list does (the position of the user arrives), so the list
  // follows it; a professional the user already moved away from is not brought back for nothing.
  private revealedFor: string | null = null;
  private revealedAt = -1;

  private revealCard(id: string, index: number) {
    if (this.revealedFor === id && this.revealedAt === index) return;
    this.revealedFor = id;
    this.revealedAt = index;
    // The cards are drawn after this effect runs
    setTimeout(() => this.showCard(index, 'auto'), 0);
  }

  // Where the Pro subscription exists, the pin of a subscriber has its own color (gold) and is drawn above the others
  protected readonly proOn = proSubscriptionEnabled();
  protected readonly proMarker: google.maps.MarkerOptions = { zIndex: 10 };

  protected markerIcon(index: number, pro = false) {
    if (index === this.selected()) return pin('#a87558');
    return pin(this.proOn && pro ? '#d19a1f' : '#46586d');
  }

  // Button: asks for the position (the browser prompt only shows if it wasn't decided yet)
  protected async locateMe() {
    if (await this.userLocation.request()) {
      // A new object every time, so the map goes there even after it was dragged away
      this.center.set({ ...this.userLocation.position()! });
    } else {
      this.feedback.show(
        $localize`Não foi possível obter a sua localização. Permita o acesso no navegador.`,
      );
    }
  }
}
