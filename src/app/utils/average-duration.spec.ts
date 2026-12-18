import { averageDuration } from './average-duration';

describe('averageDuration', () => {
  const professionals = [
    { services: [{ name: 'Escova', durationMinutes: 60 }] },
    {
      services: [
        { name: 'Escova', durationMinutes: 45 },
        { name: 'Babyliss', durationMinutes: 50 },
      ],
    },
    { services: [{ name: 'Escova', durationMinutes: 0 }] },
    {},
  ];

  it('averages the durations of the service among those who offer it, rounded', () => {
    expect(averageDuration(professionals, 'Escova')).toBe(53);
    expect(averageDuration(professionals, 'Babyliss')).toBe(50);
  });

  it('is null when nobody offers it', () => {
    expect(averageDuration(professionals, 'Progressiva')).toBeNull();
    expect(averageDuration([], 'Escova')).toBeNull();
  });
});
