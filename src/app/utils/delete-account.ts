import { confirmationMatches } from './accounts';
import { errorCode } from './error-code';

// Deleting your own account (the stores require it; the app has the same screen). The rules live here.

// How the person proves it is them before the deletion: the password, or the Google account for those who signed in
// with Google. An account with both is asked for the password.
export type ReauthMethod = 'password' | 'google';

export const reauthMethod = (providerIds: string[]): ReauthMethod | null => {
  if (providerIds.includes('password')) return 'password';
  if (providerIds.includes('google.com')) return 'google';
  return null;
};

// What went wrong, in the words of the page
export type DeleteFailure =
  'password' | 'recent' | 'payment' | 'admin' | 'limit' | 'network' | 'generic';

export const failureOf = (error: unknown): DeleteFailure => {
  const code = errorCode(error);
  const message = (error as { message?: string } | null | undefined)?.message ?? '';
  if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') return 'password';
  if (code === 'auth/too-many-requests' || code === 'functions/resource-exhausted') return 'limit';
  if (code === 'auth/network-request-failed' || code === 'functions/unavailable') return 'network';
  // The server asks for a recent login when the session is old (see deleteMyAccount in functions/src/accounts.ts)
  if (code === 'functions/unauthenticated' && message.includes('recent-login-required')) {
    return 'recent';
  }
  if (code === 'functions/failed-precondition') {
    if (message.includes('payment still open')) return 'payment';
    if (message.includes('admin account')) return 'admin';
  }
  return 'generic';
};

// The button works when the e-mail is typed (the id, for an account without e-mail) and, for the password, when there
// is one
export const canDelete = (
  account: { uid: string; email: string },
  method: ReauthMethod | null,
  typed: string,
  password: string,
) =>
  method !== null &&
  confirmationMatches(account, typed) &&
  (method !== 'password' || password.length > 0);
