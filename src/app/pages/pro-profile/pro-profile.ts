import { MatIconModule } from '@angular/material/icon';
import {
  ChangeDetectorRef,
  Component,
  computed,
  DoCheck,
  effect,
  input,
  signal,
  inject,
} from '@angular/core';
import { Spinner } from '../../components/spinner/spinner';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { formatCpf, isValidCpf } from '../../utils/cpf';
import { FocusPipe } from '../../utils/focus.pipe';
import { dotsWindow } from '../../utils/photo-dots';
import { moveItem } from '../../utils/reorder';
import { CatalogPipe } from '../../utils/catalog.pipe';
import { parseDuration } from '../../utils/duration';
import { ViewsLabelPipe } from '../../utils/views-label.pipe';
import { CENTER, dragPosition, keyPosition } from '../../utils/photo-drag';
import { ReviewsLabelPipe } from '../../utils/reviews-label.pipe';
import { formatPhone } from '../../utils/phone';
import {
  Availability,
  Professional,
  ImagePosition,
  DEFAULT_AVAILABILITY,
  Service,
  SERVICE_PLACES,
  tagsOf,
  ServiceMode,
  formatDuration,
  isPro,
  photoPositions,
} from '../../models/professional';
import { Auth } from '../../services/auth';
import { ProfessionalAccounts } from '../../services/professional-accounts';
import { Photos } from '../../services/photos';
import { Feedback } from '../../services/feedback';
import { Instagram } from '../../services/instagram';
import { Professionals } from '../../services/professionals';
import { APP_LANGUAGE, INTL_LOCALE } from '../../utils/locale';
import { AddressField, NO_POSITION, Position } from './address-field/address-field';
import { AvailabilityEditor } from './availability-editor/availability-editor';
import { ServicesEditor } from './services-editor/services-editor';
import { WEEKDAYS } from './weekdays';
import { log } from '../../utils/log';
import {
  aboutToParagraphs,
  hasPlace as placeOn,
  invalidDayKeys,
  missingFields,
  paragraphsToAbout,
  toAvailabilityDraft,
  togglePlace as toggleServicePlace,
} from './profile-form';
import { isServiceComplete, ServiceDraft, toService, toServiceDraft } from './service-draft';
import { PATHS } from '../../utils/paths';
import { proSignupEnabled } from '../../utils/features';

@Component({
  selector: 'app-pro-profile',
  imports: [
    CatalogPipe,
    ViewsLabelPipe,
    FocusPipe,
    ReviewsLabelPipe,
    AddressField,
    AvailabilityEditor,
    ServicesEditor,
    Spinner,
    FormsModule,
    MatIconModule,
    RouterLink,
  ],
  templateUrl: './pro-profile.html',
  styleUrl: './pro-profile.scss',
})
export class ProProfile implements DoCheck {
  private readonly auth = inject(Auth);
  private readonly accounts = inject(ProfessionalAccounts);
  private readonly professionals = inject(Professionals);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly photos = inject(Photos);
  protected readonly instagramService = inject(Instagram);
  private readonly feedback = inject(Feedback);
  private readonly changes = inject(ChangeDetectorRef);

  // Second step of the sign up: the same form, but the profile has to be complete to be sent
  readonly signup = input(false);

  protected name = '';
  protected phone = '';
  // Private: kept in professionals/{id}/private/identity, not in the public profile
  // A signal behind the property: the CPF arrives after the form is shown, and the screen has to follow
  private readonly cpfText = signal('');
  protected get cpf() {
    return this.cpfText();
  }
  protected set cpf(value: string) {
    this.cpfText.set(value);
  }
  private savedCpf = '';
  private reloadedList = false;
  protected image = '';
  protected readonly imagePosition = signal<ImagePosition>({ x: 50, y: 50 });
  // The dots under the photos of the previews of the gallery
  protected readonly dotsOf = dotsWindow;

  // What the preview of the detail of a professional shows besides the photos: her own data, as the page has them
  protected previewAbout() {
    return aboutToParagraphs(this.about)[0] ?? '';
  }

  protected previewServices() {
    return this.services
      .filter(isServiceComplete)
      .slice(0, 2)
      .map((service) => ({
        id: service.id,
        name: service.name,
        price: service.price,
        duration: formatDuration(parseDuration(service.duration) ?? 0),
      }));
  }

  protected categoryIcon(category: string) {
    return category === 'Cabelo'
      ? 'content_cut'
      : category === 'Maquiagem'
        ? 'brush'
        : 'auto_awesome';
  }
  // The photo that the previews of the gallery are showing: the card and the top of the page go together
  protected readonly previewPhoto = signal(0);

  protected goPreview(step: -1 | 1) {
    const count = this.gallery.length;
    if (!count) return;
    // After the last one it goes back to the first
    this.previewPhoto.set((this.previewPhoto() + step + count) % count);
  }

  // ----- framing the photo that the previews show, by dragging it (or with the arrows of the keyboard)
  protected readonly framing = signal(false);
  private frameLast: { x: number; y: number } | null = null;

  protected onFrameDown(event: PointerEvent) {
    this.frameLast = { x: event.clientX, y: event.clientY };
    this.framing.set(true);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  protected onFrameMove(event: PointerEvent) {
    if (!this.frameLast) return;
    const dx = event.clientX - this.frameLast.x;
    const dy = event.clientY - this.frameLast.y;
    this.frameLast = { x: event.clientX, y: event.clientY };

    const frame = event.currentTarget as HTMLElement;
    const image = frame.querySelector('img');
    if (!image) return;
    this.setPhotoPosition(
      dragPosition(
        this.photoPosition(),
        dx,
        dy,
        { width: frame.clientWidth, height: frame.clientHeight },
        { width: image.naturalWidth, height: image.naturalHeight },
      ),
    );
  }

  protected onFrameUp() {
    if (!this.frameLast) return;
    this.frameLast = null;
    this.framing.set(false);
    // The crop is saved when the drag ends
    this.autoSave();
  }

  protected onFrameKey(event: KeyboardEvent) {
    const moved = keyPosition(this.photoPosition(), event.key);
    if (moved) {
      event.preventDefault();
      this.setPhotoPosition(moved);
      this.autoSave();
    }
  }

  private photoPosition() {
    return this.galleryPositions()[this.previewPhoto()] ?? CENTER;
  }

  private setPhotoPosition(position: ImagePosition) {
    this.galleryPositions.update((all) =>
      all.map((current, index) => (index === this.previewPhoto() ? position : current)),
    );
  }
  // The previews of the round photo: the name, and a date like the one of a booking
  protected previewName() {
    return this.name.trim() || $localize`Seu nome`;
  }
  protected readonly sampleDay = new Date(Date.now() - 86_400_000)
    .toLocaleDateString(INTL_LOCALE, { day: 'numeric', month: 'short' })
    .replace('.', '');
  protected readonly sampleWhen = `${new Date(Date.now() + 86_400_000).toLocaleDateString(INTL_LOCALE, { weekday: 'short', day: 'numeric', month: 'long' })} · 10:10`;
  // The crop of each photo of the gallery, in the same order as `gallery` (the cards and the top of the page show it)
  protected readonly galleryPositions = signal<ImagePosition[]>([]);
  protected gallery: string[] = [];
  private removedPhotos: string[] = [];
  protected readonly address = signal('');
  protected readonly servicePlaces = SERVICE_PLACES;
  // Nothing is chosen on a new sign up: the professional has to pick one
  protected readonly serviceMode = signal<ServiceMode | null>(null);
  protected about = '';
  protected services: ServiceDraft[] = [];
  protected readonly serviceTried = signal(false);
  protected readonly position = signal<Position>(NO_POSITION);
  protected availability: Availability = structuredClone(DEFAULT_AVAILABILITY);
  protected readonly weekdays = WEEKDAYS;

  protected readonly visible = signal(true);
  protected readonly saving = signal(false);
  // The address only counts once a suggestion was chosen (see the address field)
  protected readonly addressConfirmed = signal(false);
  // The profile photo and the gallery have their own loading
  protected readonly uploading = signal(false);
  protected readonly uploadingGallery = signal(false);
  private filled = false;
  // The CPF is read apart from the profile: until it came (or failed) the form is not complete, and nothing is missing yet
  private cpfLoaded = false;

  protected readonly uid = computed(() => this.auth.user()?.uid ?? '');
  protected readonly profile = computed(() => this.professionals.byId(this.uid()));

  // The link to the Pro subscription (only where it is open to subscribe)
  protected readonly proEnabled = proSignupEnabled();
  protected readonly proPath = PATHS.proSubscription;
  protected readonly isPro = computed(() => {
    const profile = this.profile();
    return !!profile && isPro(profile);
  });

  constructor() {
    // Back from Instagram (see pages/pro-instagram): the connection is finished here, with a small loading in the
    // Instagram section instead of a screen of its own
    const params = this.route.snapshot.queryParamMap;
    if (params.has('code') || params.has('error_description')) {
      queueMicrotask(() =>
        this.finishInstagram(
          params.get('code'),
          params.get('state') ?? undefined,
          params.get('error_description'),
        ),
      );
    }

    // The profile document may have been created after the list of professionals was loaded (first step of the
    // sign up, with e-mail or Google): the list is read again, once, when the profile is not in it
    effect(() => {
      if (
        this.reloadedList ||
        !this.uid() ||
        this.profile() ||
        this.professionals.status() !== 'ready'
      )
        return;
      this.reloadedList = true;
      void this.professionals.load();
    });

    // Fills the form once, when the profile document arrives
    effect(() => {
      const profile = this.profile();
      if (!profile || this.filled) return;

      this.filled = true;
      this.name = profile.name;
      this.phone = profile.phone ? formatPhone(profile.phone) : '';
      // Accounts from when there were two photos: the old cover is used when there is no profile photo
      const legacy = profile as Professional & {
        coverImage?: string;
        coverPosition?: ImagePosition;
      };
      this.image = profile.image || legacy.coverImage || '';
      this.imagePosition.set(
        (profile.image ? profile.imagePosition : legacy.coverPosition) ?? { x: 50, y: 50 },
      );
      this.gallery = [...profile.gallery];
      this.galleryPositions.set(photoPositions(profile).map((position) => position ?? CENTER));
      this.address.set(profile.address);
      // Profiles from before this choice existed work at their address
      this.serviceMode.set(profile.serviceMode ?? (profile.address ? 'studio' : null));
      this.about = paragraphsToAbout(profile.about);
      this.services = profile.services.map(toServiceDraft);
      this.position.set({ ...profile.position });
      this.addressConfirmed.set(this.hasPosition);
      this.availability = toAvailabilityDraft(profile.availability);
      this.visible.set(profile.visible !== false);
      void this.loadCpf();
    });
  }

  protected hasPlace(place: 'studio' | 'home') {
    return placeOn(this.serviceMode(), place);
  }

  // Each place is switched on or off on its own (both on is 'both'), but one always stays on
  protected togglePlace(place: 'studio' | 'home') {
    this.serviceMode.set(toggleServicePlace(this.serviceMode(), place));
  }

  // Only home-only professionals work without an address
  protected get needsAddress() {
    return this.serviceMode() !== 'home';
  }

  protected get hasPosition() {
    const { lat, lng } = this.position();
    return lat !== 0 || lng !== 0;
  }

  // What is missing before the profile can be shown to clients
  protected get missing() {
    return missingFields({
      name: this.name,
      cpf: this.cpf,
      image: this.image,
      hasServiceMode: !!this.serviceMode(),
      needsAddress: this.needsAddress,
      address: this.address(),
      addressConfirmed: this.addressConfirmed(),
      services: this.services,
    });
  }

  // What is missing is told once each time the list changes (the toast goes away by itself, or with the X)
  private lastMissing = '';

  ngDoCheck() {
    // Not while the form is still being filled (from the profile and the CPF): what is empty then is not missing
    const loaded = this.filled && this.cpfLoaded;
    const text = loaded && this.profile() && this.missing.length ? this.missingText : '';
    if (text === this.lastMissing) return;
    this.lastMissing = text;
    // After this check: the messages are drawn by the root of the app, which was already checked
    if (text) queueMicrotask(() => this.feedback.show(text, 5500));
  }

  protected get missingText() {
    return `Para ${this.signup() ? 'enviar o cadastro' : 'publicar'} falta: ${this.missing.join(', ')}.`;
  }

  // Days where the closing time isn't after the opening time
  protected get invalidDays() {
    const invalid = invalidDayKeys(
      this.availability,
      this.weekdays.map(({ key }) => key),
    );
    return this.weekdays.filter(({ key }) => invalid.includes(key));
  }

  // Shows the feedback: it stacks with the ones that are still showing
  private show(text: string, milliseconds = 5500) {
    this.feedback.show(text, milliseconds);
  }

  protected async uploadProfilePhoto(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.uploading.set(true);
    try {
      this.image = await this.photos.upload(this.uid(), 'profile', file);
      // A new photo starts centered
      this.imagePosition.set({ x: 50, y: 50 });
    } catch (error) {
      this.showUploadError(error);
    } finally {
      this.uploading.set(false);
    }
  }

  protected async uploadGalleryPhotos(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;

    this.uploadingGallery.set(true);
    try {
      const urls = await Promise.all(
        files.map((file) => this.photos.upload(this.uid(), 'gallery', file)),
      );
      // The new photos start centered
      this.galleryPositions.update((all) => [...all, ...urls.map(() => CENTER)]);
      this.gallery = [...this.gallery, ...urls];
      this.autoSave();
    } catch (error) {
      this.showUploadError(error);
    } finally {
      this.uploadingGallery.set(false);
    }
  }

  // ----- the order of the photos of the gallery (the first is the cover of the cards and of the top of the page)
  // The place of the photo that is being dragged (null: none)
  protected readonly dragFrom = signal<number | null>(null);
  protected readonly dragOver = signal<number | null>(null);

  protected moveGalleryPhoto(from: number, to: number) {
    // The crop goes with its photo
    this.galleryPositions.set(moveItem(this.galleryPositions(), from, to));
    this.gallery = moveItem(this.gallery, from, to);
    this.previewPhoto.set(to);
    this.autoSave();
  }

  protected onDragStart(event: DragEvent, index: number) {
    this.dragFrom.set(index);
    event.dataTransfer?.setData('text/plain', String(index));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  protected onDragOver(event: DragEvent, index: number) {
    if (this.dragFrom() === null) return;
    // Allows the drop
    event.preventDefault();
    this.dragOver.set(index);
  }

  protected onDrop(event: DragEvent, index: number) {
    event.preventDefault();
    const from = this.dragFrom();
    this.endDrag();
    if (from !== null && from !== index) this.moveGalleryPhoto(from, index);
  }

  protected endDrag() {
    this.dragFrom.set(null);
    this.dragOver.set(null);
  }

  protected removeGalleryPhoto(url: string) {
    const index = this.gallery.indexOf(url);
    this.galleryPositions.update((all) => all.filter((_, i) => i !== index));
    this.gallery = this.gallery.filter((photo) => photo !== url);
    this.previewPhoto.set(Math.min(this.previewPhoto(), Math.max(this.gallery.length - 1, 0)));
    this.removedPhotos.push(url);
    this.autoSave();
  }

  protected showUploadError(error: unknown) {
    log.error('Upload failed', error);
    this.show($localize`Não foi possível enviar a foto. Use uma imagem e tente novamente.`);
  }

  // Photos that the profile no longer uses: deleted from the storage when it is saved
  protected discardPhotos(urls: string[]) {
    this.removedPhotos.push(...urls);
  }

  protected readonly serviceComplete = isServiceComplete;

  private async loadCpf() {
    try {
      this.savedCpf = await this.accounts.getCpf(this.uid());
      // What was typed before the answer came is kept
      if (!this.cpf) this.cpf = formatCpf(this.savedCpf);
    } catch (error) {
      log.error('Failed to load the CPF', error);
    } finally {
      this.cpfLoaded = true;
      // A plain field does not schedule a check: ngDoCheck has to run again to tell what is missing
      this.changes.markForCheck();
    }
  }

  protected get cpfValid() {
    return isValidCpf(this.cpf);
  }

  protected onPhoneInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.phone = formatPhone(input.value);
    input.value = this.phone;
  }

  protected onCpfInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.cpf = formatCpf(input.value);
    input.value = this.cpf;
  }

  // Only a valid CPF is saved, and only when it changed
  private async saveCpf() {
    if (!isValidCpf(this.cpf) || this.cpf === this.savedCpf) return;
    await this.accounts.saveCpf(this.uid(), this.cpf);
    this.savedCpf = this.cpf;
  }

  // The services that are filled in, ready to be saved
  private completeServices(): Service[] {
    return this.services.filter(isServiceComplete).map(toService);
  }

  // What the form writes to the profile. `place` is left out when it can't be saved yet.
  private profileFields(services: Service[], draft = false) {
    // A draft keeps the previous address until a suggestion is chosen, and the previous hours while they are invalid
    const keepAddress = draft && this.needsAddress && !this.addressConfirmed();
    const keepHours = draft && this.invalidDays.length > 0;
    return {
      name: this.name.trim(),
      phone: this.phone.trim(),
      image: this.image.trim(),
      imagePosition: this.imagePosition(),
      galleryPositions: this.galleryPositions(),
      serviceMode: this.serviceMode(),
      lang: APP_LANGUAGE,
      ...(keepAddress
        ? {}
        : {
            // Home-only professionals have no address on the map
            address: this.needsAddress ? this.address().trim() : '',
            position: this.needsAddress ? this.position() : NO_POSITION,
          }),
      about: aboutToParagraphs(this.about),
      services,
      tags: tagsOf(services),
      gallery: this.gallery,
      ...(keepHours
        ? {}
        : {
            availability: {
              slotMinutes: Number(this.availability.slotMinutes),
              weekly: this.availability.weekly,
              blockedRanges: this.availability.blockedRanges,
            },
          }),
    };
  }

  // Saved by itself when a field loses focus: a draft, nothing is sent for approval
  private autoSaveTimer?: ReturnType<typeof setTimeout>;
  private lastSaved = '';

  // What is compared to know whether there is anything new to save
  private snapshot(fields: object) {
    return JSON.stringify({ ...fields, cpf: this.cpf });
  }

  protected autoSave() {
    clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = setTimeout(() => this.saveDraft(), 400);
  }

  private async saveDraft() {
    if (!this.filled || this.saving()) return;
    const fields = this.profileFields(this.completeServices(), true);
    // Once the sign up is sent, `visible` and `published` follow the form; before, the profile isn't shown anyway
    const visible = this.visible();
    const status = this.signup()
      ? {}
      : { visible, published: visible && this.missing.length === 0 };
    const snapshot = this.snapshot({ ...fields, ...status });
    if (snapshot === this.lastSaved) return;

    try {
      await this.accounts.update(this.uid(), { ...fields, ...status });
      await this.saveCpf();
      this.lastSaved = snapshot;
      // A short toast, like the other messages of the screen
      this.show($localize`Alterações salvas`, 2500);
    } catch (error) {
      log.error('Failed to auto save the profile', error);
    }
  }

  protected async save() {
    clearTimeout(this.autoSaveTimer);
    if (this.invalidDays.length) {
      this.show($localize`O horário de fechamento precisa ser depois do de abertura.`);
      return;
    }

    if (this.signup() && this.missing.length) {
      this.serviceTried.set(true);
      this.show(`Para enviar o cadastro falta: ${this.missing.join(', ')}.`);
      return;
    }

    this.serviceTried.set(true);
    if (!this.services.every((service) => this.serviceComplete(service))) {
      this.show(
        $localize`Preencha todos os campos obrigatórios dos serviços ou remova os que estiverem vazios.`,
      );
      return;
    }

    this.saving.set(true);

    const services = this.completeServices();
    // Clients only see profiles that are visible and complete
    const visible = this.visible();
    const published = visible && this.missing.length === 0;

    try {
      const fields = this.profileFields(services);
      await this.accounts.update(this.uid(), {
        ...fields,
        visible,
        published,
        // Sign up finished: the account now waits for an admin
        // (a denied sign up is sent again: the denial is cleared)
        ...(this.signup() ? { submitted: true } : {}),
        ...(this.signup() && this.profile()?.rejected ? { rejected: false } : {}),
      });
      await this.saveCpf();
      this.lastSaved = this.snapshot(fields);
      // Only deletes the removed photos once the profile no longer points to them
      await Promise.all(this.removedPhotos.map((url) => this.photos.remove(url)));
      this.removedPhotos = [];
      if (this.signup()) {
        await this.auth.finishSignup();
        return;
      }
      await this.professionals.load();
      this.show(
        published
          ? $localize`Perfil salvo e publicado! Os clientes já podem encontrar você.`
          : !visible
            ? $localize`Perfil salvo, mas oculto. Marque "Mostrar meu perfil para os clientes" para publicar.`
            : $localize`Perfil salvo, mas ainda não publicado. Falta: ${this.missing.join(', ')}:missing:.`,
      );
    } catch (error) {
      log.error('Failed to save profile', error);
      this.show($localize`Não foi possível salvar. Tente novamente.`);
    } finally {
      this.saving.set(false);
    }
  }

  protected readonly instagramBusy = signal(false);

  private async finishInstagram(
    code: string | null,
    state: string | undefined,
    errorDescription: string | null,
  ) {
    // The code is not kept in the address (it works once, and a reload must not try it again)
    void this.router.navigate([], { queryParams: {}, replaceUrl: true });
    this.instagramBusy.set(true);
    try {
      if (!code) {
        this.show(errorDescription || $localize`O acesso não foi autorizado.`);
        return;
      }
      const { username } = await this.instagramService.finish(code, state);
      await this.professionals.load();
      this.show($localize`Instagram conectado: @${username}:username:.`);
    } catch (error) {
      log.error('Failed to connect Instagram', error);
      const message = (error as { message?: string }).message ?? '';
      this.show(
        message === 'invalid-state'
          ? $localize`A conexão expirou. Tente conectar de novo.`
          : message.replace(/^.*?Instagram:/, 'Instagram:') ||
              $localize`Tente novamente em instantes.`,
      );
    } finally {
      this.instagramBusy.set(false);
    }
  }

  // Leaves the site for Instagram: what was typed is saved first, so nothing is lost on the way back
  protected async connectInstagram() {
    clearTimeout(this.autoSaveTimer);
    await this.saveDraft();
    this.instagramService.connect();
  }

  protected async refreshInstagram() {
    this.instagramBusy.set(true);
    try {
      const { photos } = await this.instagramService.refresh();
      await this.professionals.load();
      this.show($localize`Fotos do Instagram atualizadas (${photos}:photos:).`);
    } catch (error) {
      log.error('Failed to refresh Instagram', error);
      this.show($localize`Não foi possível atualizar as fotos do Instagram. Tente novamente.`);
    } finally {
      this.instagramBusy.set(false);
    }
  }

  protected async disconnectInstagram() {
    if (
      !confirm(
        $localize`Desconectar o Instagram? As fotos importadas deixam de aparecer no seu perfil.`,
      )
    )
      return;

    this.instagramBusy.set(true);
    try {
      await this.instagramService.disconnect();
      await this.professionals.load();
      this.show($localize`Instagram desconectado.`);
    } catch (error) {
      log.error('Failed to disconnect Instagram', error);
      this.show($localize`Não foi possível desconectar. Tente novamente.`);
    } finally {
      this.instagramBusy.set(false);
    }
  }

  // The navigation waits for the sign out: while the account is still signed in, the guard of the login
  // sends a professional back to the agenda
  protected signOut() {
    this.auth
      .signOut()
      .then(() => {
        this.router.navigateByUrl(PATHS.proLogin);
        this.feedback.show($localize`Você saiu da conta`);
      })
      .catch((error) => log.error('Sign out failed', error));
  }
}
