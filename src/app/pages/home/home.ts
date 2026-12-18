import { CarouselArrows } from '../../components/carousel-arrows/carousel-arrows';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { FocusPipe } from '../../utils/focus.pipe';
import { ReviewsLabelPipe } from '../../utils/reviews-label.pipe';
import { Component, computed, signal, inject } from '@angular/core';
import { CardsView } from '../../services/cards-view';
import { Favorites } from '../../services/favorites';
import { Auth } from '../../services/auth';
import { UserLocation } from '../../services/user-location';
import { Spinner } from '../../components/spinner/spinner';
import {
  photoPositions,
  hasLocation,
  ImagePosition,
  isPro,
  shortLocationLabel,
  Professional,
  SERVICE_ICONS,
  SERVICE_NAMES,
  ServiceCategory,
} from '../../models/professional';
import { ClientCity } from '../../services/client-city';
import { Professionals } from '../../services/professionals';
import { distanceKm, formatDistance } from '../../utils/geo';
import { addressLines } from '../../utils/work-places';
import { dotsWindow } from '../../utils/photo-dots';
import { T } from '../../utils/texts';
import { environment } from '../../../environments/environment';
import { CatalogPipe } from '../../utils/catalog.pipe';
import { featuredPro, newSeed } from '../../utils/featured';
import { PATHS } from '../../utils/paths';
import { wideScreen } from '../../utils/screen';
import { nearbyOrder } from '../../utils/nearby';
import { proSubscriptionEnabled } from '../../utils/features';
import { ProBadge } from '../../components/pro-badge/pro-badge';
import { log } from '../../utils/log';
import { SiteFooter } from '../../components/site-footer/site-footer';

const CATEGORY_ICONS: Record<string, string> = { Maquiagem: 'brush', Cabelo: 'content_cut' };

type Salon = {
  id: string;
  tags: string;
  tagList: string[];
  name: string;
  image: string;
  imagePosition?: ImagePosition;
  // The part of each photo that shows (see photoPositions)
  positions: (ImagePosition | undefined)[];
  // Work photos shown in the featured card (the profile photo when there is no gallery)
  photos: string[];
  // One line for each address of the professional
  addresses: string[];
  rating: number;
  reviews: string;
  distance: string | null;
  distanceKm: number | null;
  // Has an address (on the map). The ones that only go to the client's home do not.
  located: boolean;
  // Works at an address and also goes to the client's home (the card shows both)
  alsoHome: boolean;
  // Only goes to the client's home (the icon of its line is the house, not the studio)
  homeOnly: boolean;
  // An active Pro subscription (the badge only shows where the subscription exists)
  pro: boolean;
};

@Component({
  selector: 'app-home',
  imports: [
    SiteFooter,
    CarouselArrows,
    CatalogPipe,
    ReviewsLabelPipe,
    FocusPipe,
    RouterLink,
    ProBadge,
    Spinner,
    MatIconModule,
  ],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home {
  private readonly auth = inject(Auth);
  protected readonly professionals = inject(Professionals);
  private readonly city = inject(ClientCity);
  private readonly userLocation = inject(UserLocation);
  protected readonly favorites = inject(Favorites);

  protected readonly t = T;
  // "Buscar profissionais": on a wide screen it leads to the map (its filters are in a card), on a phone to the search screen
  private readonly wide = wideScreen();
  protected readonly searchPath = computed(() => (this.wide() ? PATHS.explore : PATHS.search));
  protected readonly dotsOf = dotsWindow;
  // The section of featured professionals is only shown in the test environment for now. Where the Pro subscription
  // exists it has the subscribers, in a rotation; without it, the best rated.
  private readonly proOn = proSubscriptionEnabled();
  protected readonly showFeatured = this.proOn || environment.features.featuredProfessionals;
  // Taken once per visit: the order of the subscribers does not move while the page is open
  private readonly seed = newSeed();
  protected readonly firstName = computed(
    () => this.auth.user()?.displayName?.trim().split(/\s+/)[0] || $localize`visitante`,
  );

  private readonly salons = computed<Salon[]>(() =>
    this.city.published().map((professional) => this.toSalon(professional)),
  );

  protected readonly featuredSalons = computed(() =>
    this.proOn
      ? featuredPro(this.salons(), this.seed)
      : [...this.salons()].sort((a, b) => b.rating - a.rating).slice(0, 8),
  );

  // The professionals the client hearted
  protected readonly followed = computed(() => {
    const ids = this.favorites.ids();
    return this.salons().filter((salon) => ids.includes(salon.id));
  });

  // Chips of "Mais buscados": both start selected and they can be selected together
  protected readonly interests = ['Maquiagem', 'Cabelo'];
  // How the nearby professionals are shown: one card under the other, or a carousel
  protected readonly nearbyView = inject(CardsView);
  protected readonly activeInterests = signal<string[]>([...this.interests]);

  // At least one chip always stays selected
  protected toggleInterest(interest: string) {
    this.activeInterests.update((active) => {
      if (!active.includes(interest)) return [...active, interest];
      return active.length > 1 ? active.filter((i) => i !== interest) : active;
    });
  }

  // Everybody, not only the closest ones: first who has an address (the closest first), then who only goes to the client's
  // home (the best rating first)
  protected readonly nearbyOffers = computed(() =>
    nearbyOrder(
      this.salons().filter((salon) => {
        // With every chip selected nothing is filtered out, even professionals with other tags
        const active = this.activeInterests();
        return (
          active.length === this.interests.length ||
          salon.tagList.some((tag) => active.includes(tag))
        );
      }),
    ),
  );

  // Photo being shown in each featured card
  // Photos that finished loading (or failed), so the spinner stops
  protected readonly loadedPhotos = signal<string[]>([]);
  protected readonly photoIndex = signal<Record<string, number | undefined>>({});

  // The heart sits inside a card that is a link: it must not open the page
  protected toggleFavorite(event: Event, id: string) {
    event.stopPropagation();
    this.favorites.toggle(id).catch((error) => log.error('Failed to update favorite', error));
  }

  protected photoLoaded(url: string) {
    this.loadedPhotos.update((urls) => (urls.includes(url) ? urls : [...urls, url]));
  }

  protected onPhotosScroll(event: Event, id: string) {
    const element = event.target as HTMLElement;
    const index = Math.round(element.scrollLeft / element.clientWidth);
    if (this.photoIndex()[id] !== index)
      this.photoIndex.update((current) => ({ ...current, [id]: index }));
  }

  private toSalon(professional: Professional): Salon {
    const position = this.userLocation.position();
    const km =
      position && hasLocation(professional) ? distanceKm(position, professional.position) : null;

    return {
      id: professional.id,
      name: professional.name,
      image: professional.image,
      imagePosition: professional.imagePosition,
      positions: photoPositions(professional),
      photos: professional.gallery.length ? professional.gallery : [professional.image],
      addresses: addressLines(professional, position, shortLocationLabel),
      rating: professional.rating,
      reviews: professional.reviewsCount,
      tags: professional.tags.join(' . '),
      tagList: professional.tags,
      distance: km === null ? null : formatDistance(km),
      distanceKm: km,
      located: hasLocation(professional),
      alsoHome: professional.serviceMode === 'both',
      homeOnly: professional.serviceMode === 'home',
      pro: isPro(professional),
    };
  }

  // The names of the services that at least one published professional offers
  private readonly offeredServices = computed(
    () =>
      new Set(
        this.city
          .published()
          .flatMap((professional) => professional.services.map((service) => service.name)),
      ),
  );

  // The services of the categories selected in "Categorias", only the ones some professional offers
  // One row per category: Maquiagem on the first line, Cabelo on the second
  protected readonly serviceRows = computed(() =>
    this.interests
      .filter((category) => this.activeInterests().includes(category))
      .map((category) => ({
        category,
        services: SERVICE_NAMES[category as ServiceCategory]
          .filter((name) => this.offeredServices().has(name))
          .map((name) => ({ name, icon: SERVICE_ICONS[name] ?? CATEGORY_ICONS[category] })),
      }))
      // A category without any service on offer leaves no empty line
      .filter((row) => row.services.length),
  );
}
