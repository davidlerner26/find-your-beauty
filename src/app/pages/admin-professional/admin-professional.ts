import { placesOf } from '../../utils/work-places';
import { AddressPipe } from '../../utils/address';
import { MatIconModule } from '@angular/material/icon';
import { Component, computed, input, resource, signal, inject } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { PhotoViewer } from '../../components/photo-viewer/photo-viewer';
import { Spinner } from '../../components/spinner/spinner';
import { formatDuration, isPro, Professional } from '../../models/professional';
import { Admin } from '../../services/admin';
import { FocusPipe } from '../../utils/focus.pipe';
import { proSubscriptionEnabled } from '../../utils/features';
import { INTL_LOCALE } from '../../utils/locale';
import { instagramUrl } from '../../utils/instagram';
import { PricePipe } from '../../utils/price.pipe';
import { ruleLabel, visibleRules } from '../../utils/pricing';
import { T } from '../../utils/texts';
import { CatalogPipe } from '../../utils/catalog.pipe';
import { log } from '../../utils/log';
import { PATHS } from '../../utils/paths';

const WEEKDAYS = [
  $localize`Domingo`,
  $localize`Segunda`,
  $localize`Terça`,
  $localize`Quarta`,
  $localize`Quinta`,
  $localize`Sexta`,
  $localize`Sábado`,
];

// The whole profile of a professional for an admin to review, even when it is not published
@Component({
  selector: 'app-admin-professional',
  imports: [AddressPipe, CatalogPipe, PhotoViewer, FocusPipe, PricePipe, Spinner, MatIconModule],
  templateUrl: './admin-professional.html',
  styleUrl: './admin-professional.scss',
})
export class AdminProfessional {
  protected readonly placesOf = placesOf;
  private readonly admin = inject(Admin);
  private readonly location = inject(Location);
  private readonly router = inject(Router);

  protected readonly t = T;
  readonly id = input.required<string>();

  protected readonly professional = resource({
    params: () => this.id(),
    loader: ({ params: id }) => this.admin.get(id),
  });

  protected readonly cpf = resource({
    params: () => this.id(),
    loader: ({ params: id }) => this.admin.cpfOf(id),
  });

  // Index of the gallery photo open in full screen
  protected readonly openPhoto = signal<number | null>(null);
  protected readonly working = signal(false);
  protected readonly error = signal('');
  protected readonly formatDuration = formatDuration;
  protected readonly instagramUrl = instagramUrl;
  protected readonly ruleLabel = ruleLabel;
  protected readonly visibleRules = visibleRules;

  protected readonly hours = computed(() => {
    const weekly = this.professional.value()?.availability?.weekly ?? {};
    return WEEKDAYS.map((name, index) => ({ name, day: weekly[String(index)] }));
  });

  protected readonly status = computed(() => {
    const professional = this.professional.value();
    if (professional?.approved === false)
      return professional.rejected ? $localize`Negado` : $localize`Aguardando aprovação`;
    return $localize`Aprovado`;
  });

  // The plan of the professional (only where the Pro subscription exists). The data of Stripe is private: the admin
  // sees what the public profile says.
  protected readonly proEnabled = proSubscriptionEnabled();

  protected planLabel(professional: Professional) {
    if (!isPro(professional)) return $localize`Gratuito`;
    const until = professional.proUntil?.toMillis();
    if (!until) return $localize`Pro ativo`;
    const date = new Date(until).toLocaleDateString(INTL_LOCALE, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    return $localize`Pro ativo até ${date}:date:`;
  }

  protected goBack() {
    this.location.back();
  }

  protected async answer(professional: Professional, approve: boolean) {
    if (!approve && !confirm($localize`Negar o cadastro de ${professional.name}:name:?`)) return;

    this.working.set(true);
    this.error.set('');
    try {
      if (approve) await this.admin.approve(professional.id);
      else await this.admin.reject(professional.id);
      // Answered: it is no longer in the waiting list, back to the list
      this.router.navigateByUrl(PATHS.adminApprovals);
    } catch (error) {
      log.error('Failed to answer', error);
      this.error.set($localize`Não foi possível concluir. Tente novamente.`);
    } finally {
      this.working.set(false);
    }
  }
}
