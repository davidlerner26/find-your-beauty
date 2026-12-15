import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { SiteFooter } from '../../components/site-footer/site-footer';
import { Accounts } from '../../services/accounts';
import { Auth } from '../../services/auth';
import { Feedback } from '../../services/feedback';
import { confirmationText } from '../../utils/accounts';
import {
  canDelete,
  DeleteFailure,
  failureOf,
  ReauthMethod,
  reauthMethod,
} from '../../utils/delete-account';
import { log } from '../../utils/log';
import { PATHS } from '../../utils/paths';

// Deleting the own account. The stores ask for a public page for it; signed in, the person does it right here (the app has
// the same screen).
@Component({
  selector: 'app-delete-account',
  imports: [FormsModule, RouterLink, SiteFooter],
  styleUrl: './delete-account.scss',
  template: `
    <a i18n class="back" routerLink="/">← Voltar</a>
    <h1 i18n>Excluir minha conta</h1>

    <p i18n>
      Excluir a conta apaga o seu perfil, as fotos, as conversas, os favoritos, a assinatura Pro e o
      seu login. Os agendamentos e as avaliações continuam, sem o seu nome nem os seus dados
      pessoais, e os registros de pagamento são guardados como a lei exige. Não dá para desfazer.
    </p>
    <p i18n class="muted">
      Os agendamentos que ainda vão acontecer serão cancelados e o outro lado será avisado.
    </p>

    <h2 i18n>Pelo aplicativo</h2>
    <p i18n>
      Abra o aplicativo, vá em <strong>Perfil</strong> e toque em
      <strong>Excluir minha conta</strong>.
    </p>

    <h2 i18n>Por esta página</h2>
    @if (done()) {
      <p i18n class="success" role="status">
        Conta excluída. Obrigado por ter usado o Find Your Beauty.
      </p>
    } @else if (!auth.ready()) {
      <p i18n class="muted">Carregando...</p>
    } @else if (!account()) {
      <p i18n>
        Entre na sua conta para excluí-la por aqui.
        <a [routerLink]="paths.login">Entrar</a>
      </p>
    } @else if (auth.isAdmin()) {
      <p i18n class="muted">Contas de administrador não podem ser excluídas por aqui.</p>
    } @else {
      <form class="confirm" (ngSubmit)="remove()">
        <label class="field">
          <span i18n>Confirmação</span>
          <input
            type="email"
            name="typed"
            autocomplete="off"
            autocapitalize="none"
            [placeholder]="word()"
            [(ngModel)]="typed"
            [disabled]="working()"
          />
        </label>
        <p i18n class="muted">
          Para confirmar, digite <strong class="word">{{ word() }}</strong
          >.
        </p>

        @if (method() === 'password') {
          <label class="field">
            <span i18n>Senha</span>
            <input
              type="password"
              name="password"
              autocomplete="current-password"
              [(ngModel)]="password"
              [disabled]="working()"
            />
          </label>
        } @else if (method() === 'google') {
          <p i18n class="muted">Vamos pedir a sua conta do Google para confirmar que é você.</p>
        }

        @if (failure()) {
          <p class="error" role="alert">{{ failureText() }}</p>
        }

        <button type="submit" class="danger" [disabled]="!ready() || working()">
          @if (working()) {
            <ng-container i18n>Excluindo...</ng-container>
          } @else {
            <ng-container i18n>Excluir minha conta definitivamente</ng-container>
          }
        </button>
      </form>
    }

    <h2 i18n>Não consegue entrar?</h2>
    <p i18n>
      Escreva para <strong>contato@findyourbeauty.com.br</strong> pelo e-mail da conta, pedindo a
      exclusão. Respondemos em até 15 dias.
    </p>

    <app-site-footer />
  `,
})
export class DeleteAccount {
  protected readonly auth = inject(Auth);
  private readonly accounts = inject(Accounts);
  private readonly feedback = inject(Feedback);

  protected readonly paths = PATHS;
  protected typed = '';
  protected password = '';
  protected readonly working = signal(false);
  protected readonly done = signal(false);
  protected readonly failure = signal<DeleteFailure | null>(null);

  protected readonly account = computed(() => {
    const user = this.auth.user();
    return user ? { uid: user.uid, email: user.email ?? '' } : null;
  });
  protected readonly word = computed(() => {
    const account = this.account();
    return account ? confirmationText(account) : '';
  });
  protected readonly method = computed<ReauthMethod | null>(() =>
    reauthMethod(this.auth.user()?.providerData.map((provider) => provider.providerId) ?? []),
  );

  protected ready() {
    const account = this.account();
    return !!account && canDelete(account, this.method(), this.typed, this.password);
  }

  protected failureText() {
    switch (this.failure()) {
      case 'password':
        return $localize`Senha incorreta.`;
      case 'recent':
        return $localize`Por segurança, confirme que é você de novo e tente outra vez.`;
      case 'payment':
        return $localize`Você tem um agendamento com pagamento em aberto. Cancele o agendamento antes de excluir a conta.`;
      case 'admin':
        return $localize`Contas de administrador não podem ser excluídas por aqui.`;
      case 'limit':
        return $localize`Muitas tentativas. Tente de novo mais tarde.`;
      case 'network':
        return $localize`Sem conexão. Verifique a internet e tente de novo.`;
      default:
        return $localize`Não foi possível excluir a conta. Tente novamente.`;
    }
  }

  protected async remove() {
    if (!this.ready() || this.working()) return;
    this.working.set(true);
    this.failure.set(null);
    try {
      await this.auth.reauthenticate(this.method() === 'password' ? this.password : null);
      await this.accounts.removeMine(this.typed);
      // Done on the server; closes the session here too, and the page tells it
      this.done.set(true);
      await this.auth
        .signOut()
        .catch((error) => log.warn('Failed to sign out after the deletion', error));
      this.feedback.show($localize`Conta excluída.`, 5000);
    } catch (error) {
      // The person closed the Google window: nothing happened
      const code = (error as { code?: string } | null)?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
      log.error('Failed to delete the account', error);
      this.failure.set(failureOf(error));
      if (this.failure() === 'password') this.password = '';
    } finally {
      this.working.set(false);
    }
  }
}
