// The average duration of a service among the professionals that offer it (the default an admin starts a new service with)
export type WithServices = { services?: { name?: string; durationMinutes?: number }[] };

// Minutes, rounded; null when nobody offers a service with this exact name (a combo is a name of its own)
export const averageDuration = (professionals: WithServices[], name: string) => {
  const minutes = professionals
    .flatMap((professional) => professional.services ?? [])
    .filter(
      (service) =>
        service.name === name &&
        typeof service.durationMinutes === 'number' &&
        service.durationMinutes > 0,
    )
    .map((service) => service.durationMinutes as number);
  return minutes.length ? Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length) : null;
};
