import { canDelete, failureOf, reauthMethod } from './delete-account';

describe('reauthMethod', () => {
  it('asks for the password when the account has one, even with Google too', () => {
    expect(reauthMethod(['password'])).toBe('password');
    expect(reauthMethod(['google.com', 'password'])).toBe('password');
  });

  it('asks for Google when it is the only way in', () => {
    expect(reauthMethod(['google.com'])).toBe('google');
  });

  it('has no way to ask for anything else', () => {
    expect(reauthMethod([])).toBeNull();
    expect(reauthMethod(['apple.com'])).toBeNull();
  });
});

describe('failureOf', () => {
  it('knows a wrong password', () => {
    expect(failureOf({ code: 'auth/wrong-password' })).toBe('password');
    expect(failureOf({ code: 'auth/invalid-credential' })).toBe('password');
  });

  it('knows when the server wants a recent login', () => {
    const error = { code: 'functions/unauthenticated', message: 'recent-login-required' };
    expect(failureOf(error)).toBe('recent');
    expect(failureOf({ code: 'functions/unauthenticated', message: 'Sign in first' })).toBe(
      'generic',
    );
  });

  it('knows a payment still open and an admin account', () => {
    expect(
      failureOf({
        code: 'functions/failed-precondition',
        message: 'The account has a booking with a payment still open: cancel it first',
      }),
    ).toBe('payment');
    expect(
      failureOf({
        code: 'functions/failed-precondition',
        message: 'An admin account is not deleted here: take the admin flag away first',
      }),
    ).toBe('admin');
  });

  it('knows too many tries and a missing connection', () => {
    expect(failureOf({ code: 'auth/too-many-requests' })).toBe('limit');
    expect(failureOf({ code: 'functions/resource-exhausted' })).toBe('limit');
    expect(failureOf({ code: 'auth/network-request-failed' })).toBe('network');
  });

  it('copes with anything that is thrown', () => {
    expect(failureOf(null)).toBe('generic');
    expect(failureOf(new Error('boom'))).toBe('generic');
  });
});

describe('canDelete', () => {
  const account = { uid: 'u1', email: 'Ana@Example.com' };

  it('needs the e-mail typed, without caring about the case or the spaces', () => {
    expect(canDelete(account, 'password', ' ana@example.com ', 'secret')).toBe(true);
    expect(canDelete(account, 'password', 'other@example.com', 'secret')).toBe(false);
  });

  it('needs the password only when that is how the person proves it', () => {
    expect(canDelete(account, 'password', 'ana@example.com', '')).toBe(false);
    expect(canDelete(account, 'google', 'ana@example.com', '')).toBe(true);
  });

  it('asks for the id when the account has no e-mail', () => {
    expect(canDelete({ uid: 'u1', email: '' }, 'google', 'u1', '')).toBe(true);
  });

  it('is off when there is no way to prove who it is', () => {
    expect(canDelete(account, null, 'ana@example.com', 'secret')).toBe(false);
  });
});
