import { describe, expect, it } from 'vitest';
import {
  anonymizedBooking,
  clientsCount,
  confirmationMatches,
  DELETED_NAME,
  DELETED_UID,
  hasOpenPayment,
  isRecentLogin,
  matchesQuery,
  statusAfterDeletion,
  upcomingCount,
} from '../src/accounts';

describe('matchesQuery', () => {
  const account = { uid: 'abc123', email: 'Ana@Example.com', displayName: 'Ana Souza' };

  it('finds an account by e-mail, name or id, without caring about the case', () => {
    expect(matchesQuery(account, 'ana@exam')).toBe(true);
    expect(matchesQuery(account, 'SOUZA')).toBe(true);
    expect(matchesQuery(account, 'c12')).toBe(true);
    expect(matchesQuery(account, 'maria')).toBe(false);
  });

  it('lists everything for an empty search, and copes with a missing e-mail or name', () => {
    expect(matchesQuery(account, '  ')).toBe(true);
    expect(matchesQuery({ uid: 'x' }, 'ana')).toBe(false);
  });
});

describe('confirmationMatches', () => {
  it('asks for the e-mail of the account, or its id when it has none', () => {
    expect(confirmationMatches({ uid: 'u1', email: 'Ana@Example.com' }, ' ana@example.com ')).toBe(
      true,
    );
    expect(confirmationMatches({ uid: 'u1', email: 'ana@example.com' }, 'u1')).toBe(false);
    expect(confirmationMatches({ uid: 'U1' }, 'u1')).toBe(true);
    expect(confirmationMatches({ uid: 'u1' }, '')).toBe(false);
  });
});

describe('hasOpenPayment', () => {
  const future = Date.now() + 86_400_000;

  it('is true only for a pending or confirmed booking in the future with a payment', () => {
    expect(hasOpenPayment({ paymentIntentId: 'pi_1', status: 'pending', startsAt: future })).toBe(
      true,
    );
    expect(hasOpenPayment({ paymentIntentId: 'pi_1', status: 'confirmed', startsAt: future })).toBe(
      true,
    );
    expect(hasOpenPayment({ paymentIntentId: 'pi_1', status: 'completed', startsAt: future })).toBe(
      false,
    );
    expect(hasOpenPayment({ paymentIntentId: 'pi_1', status: 'pending', startsAt: 1 })).toBe(false);
  });

  it('is false without a payment', () => {
    expect(hasOpenPayment({ status: 'pending', startsAt: future })).toBe(false);
    expect(hasOpenPayment({ paymentIntentId: 'none', status: 'pending', startsAt: future })).toBe(
      false,
    );
  });

  it('reads a Firestore timestamp too', () => {
    const startsAt = { toMillis: () => future };
    expect(hasOpenPayment({ paymentIntentId: 'pi_1', status: 'pending', startsAt })).toBe(true);
  });
});

describe('anonymizedBooking', () => {
  const booking = {
    clientUid: 'c1',
    clientName: 'Ana Souza',
    clientAddress: 'Rua A, 10',
    professionalId: 'p1',
    professionalUid: 'p1',
    professionalName: 'Bia Lima',
    notes: 'Portão azul',
    total: 200,
    paymentIntentId: 'pi_1',
  };

  it('takes the name, the address and the notes of the client, and keeps the money', () => {
    const update = anonymizedBooking(booking, 'c1')!;
    expect(update['clientName']).toBe(DELETED_NAME);
    expect(update['clientUid']).toBe(DELETED_UID);
    expect(update['notes']).toBe('');
    expect(update).toHaveProperty('clientAddress');
    expect(update).toHaveProperty('anonymizedAt');
    // what the other side and the payment records need is not touched
    expect(update).not.toHaveProperty('total');
    expect(update).not.toHaveProperty('paymentIntentId');
    expect(update).not.toHaveProperty('professionalName');
  });

  it('takes the name of the professional when the professional leaves', () => {
    const update = anonymizedBooking(booking, 'p1')!;
    expect(update['professionalName']).toBe(DELETED_NAME);
    expect(update['professionalUid']).toBeNull();
    expect(update).not.toHaveProperty('clientName');
  });

  it('is null for a booking of someone else', () => {
    expect(anonymizedBooking(booking, 'other')).toBeNull();
  });
});

describe('statusAfterDeletion', () => {
  it('cancels a booking that was still going to happen, as the side that left', () => {
    expect(statusAfterDeletion({ status: 'pending', clientUid: 'c1' }, 'c1')).toBe('cancelled');
    expect(statusAfterDeletion({ status: 'confirmed', clientUid: 'c1' }, 'p1')).toBe(
      'cancelledByProfessional',
    );
  });

  it('leaves a closed booking as it is', () => {
    expect(statusAfterDeletion({ status: 'completed', clientUid: 'c1' }, 'c1')).toBeNull();
    expect(statusAfterDeletion({ status: 'cancelled', clientUid: 'c1' }, 'c1')).toBeNull();
  });
});

describe('isRecentLogin', () => {
  const now = 1_000_000_000_000;
  it('accepts a login of the last minutes only', () => {
    expect(isRecentLogin(now / 1000 - 60, now)).toBe(true);
    expect(isRecentLogin(now / 1000 - 301, now)).toBe(false);
  });

  it('rejects a token without the time of the login', () => {
    expect(isRecentLogin(undefined, now)).toBe(false);
    expect(isRecentLogin('123', now)).toBe(false);
  });
});

describe('clientsCount', () => {
  it('counts the accounts that have no professional profile and are not admins', () => {
    expect(clientsCount([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['b'])).toBe(2);
    expect(
      clientsCount(
        [
          { id: 'a', admin: true },
          { id: 'c', admin: false },
        ],
        [],
      ),
    ).toBe(1);
    expect(clientsCount([], ['b'])).toBe(0);
  });
});

describe('upcomingCount', () => {
  it('counts only the bookings that are still in the future', () => {
    expect(upcomingCount([100, 200, null, 50], 100)).toBe(1);
    expect(upcomingCount([], 100)).toBe(0);
  });
});
