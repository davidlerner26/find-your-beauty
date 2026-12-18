import { Injectable } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { AdminCounts } from '../utils/admin-overview';
import { AccountRow } from '../utils/accounts';
import { functions } from './firebase';

// The accounts of the site, for the admins (Cloud Functions: the clients' data is closed by the Firestore rules)
@Injectable({ providedIn: 'root' })
export class Accounts {
  // Up to 20 accounts that match the e-mail, name or id typed (everything when nothing is typed)
  async search(query: string) {
    const { data } = await httpsCallable<{ query: string }, { accounts: AccountRow[] }>(
      functions,
      'searchAccounts',
    )({ query });
    return data.accounts;
  }

  // The numbers of the dashboard that the browser cannot read: clients and bookings
  async counts() {
    const { data } = await httpsCallable<void, AdminCounts>(functions, 'adminCounts')();
    return data;
  }

  // Deletes the account with everything it has: Firestore, Storage and Authentication. `confirm` is what the admin
  // typed (see confirmationText).
  async remove(uid: string, confirm: string) {
    const { data } = await httpsCallable<
      { uid: string; confirm: string },
      { ok: boolean; bookings: number; conversations: number }
    >(
      functions,
      'deleteAccount',
    )({ uid, confirm });
    return data;
  }

  // The person deletes their own account (the stores require it). The account is the one of the login; `confirm` is the
  // e-mail they typed. The login has to be recent: the server answers `recent-login-required` otherwise.
  async removeMine(confirm: string) {
    const { data } = await httpsCallable<
      { confirm: string },
      { ok: boolean; bookings: number; conversations: number }
    >(
      functions,
      'deleteMyAccount',
    )({ confirm });
    return data;
  }
}
