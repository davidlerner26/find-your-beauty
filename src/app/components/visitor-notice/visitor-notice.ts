import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

// What a visitor sees on the screens that need an account (the agenda, the messages, the notifications, the profile): that
// the visitor is not signed in, what the account is for (the content of the tag) and the button to sign in.
@Component({
  selector: 'app-visitor-notice',
  imports: [RouterLink],
  template: `
    <section class="visitor">
      <p i18n>Você não está logado.</p>
      <p class="muted"><ng-content /></p>
      <a i18n class="signin" routerLink="/entrar">Entrar</a>
    </section>
  `,
  styleUrl: './visitor-notice.scss',
})
export class VisitorNotice {}
