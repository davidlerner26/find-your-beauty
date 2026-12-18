import { MatIconModule } from '@angular/material/icon';
import { Component, signal, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Admin as AdminService } from '../../services/admin';
import { Overview } from '../../utils/admin-overview';
import { log } from '../../utils/log';
import { PATHS } from '../../utils/paths';

@Component({
  selector: 'app-admin',
  imports: [RouterLink, MatIconModule],
  templateUrl: './admin.html',
  styleUrl: './admin.scss',
})
export class Admin {
  private readonly admin = inject(AdminService);

  protected readonly paths = PATHS;
  // The cards with the numbers
  protected readonly overview = signal<Overview | null>(null);

  constructor() {
    this.admin
      .overview()
      .then((overview) => this.overview.set(overview))
      .catch((error) => log.error('Failed to load the numbers of the dashboard', error));
  }
}
