// The cities where a professional works: a list of (state, city). At least one is needed to publish a profile.

export type ServiceArea = { state: string; city: string };

// The 27 states, by their two-letter code (the cities of each one are in `cities.ts`, loaded on demand)
export const STATES: { code: string; name: string }[] = [
  { code: 'AC', name: 'Acre' },
  { code: 'AL', name: 'Alagoas' },
  { code: 'AP', name: 'Amapá' },
  { code: 'AM', name: 'Amazonas' },
  { code: 'BA', name: 'Bahia' },
  { code: 'CE', name: 'Ceará' },
  { code: 'DF', name: 'Distrito Federal' },
  { code: 'ES', name: 'Espírito Santo' },
  { code: 'GO', name: 'Goiás' },
  { code: 'MA', name: 'Maranhão' },
  { code: 'MT', name: 'Mato Grosso' },
  { code: 'MS', name: 'Mato Grosso do Sul' },
  { code: 'MG', name: 'Minas Gerais' },
  { code: 'PA', name: 'Pará' },
  { code: 'PB', name: 'Paraíba' },
  { code: 'PR', name: 'Paraná' },
  { code: 'PE', name: 'Pernambuco' },
  { code: 'PI', name: 'Piauí' },
  { code: 'RJ', name: 'Rio de Janeiro' },
  { code: 'RN', name: 'Rio Grande do Norte' },
  { code: 'RS', name: 'Rio Grande do Sul' },
  { code: 'RO', name: 'Rondônia' },
  { code: 'RR', name: 'Roraima' },
  { code: 'SC', name: 'Santa Catarina' },
  { code: 'SP', name: 'São Paulo' },
  { code: 'SE', name: 'Sergipe' },
  { code: 'TO', name: 'Tocantins' },
];

// What the profiles from before the areas existed are taken as: they all work in the city of Rio de Janeiro
export const DEFAULT_AREA: ServiceArea = { state: 'RJ', city: 'Rio de Janeiro' };

const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export const sameArea = (a: ServiceArea, b: ServiceArea) =>
  a.state === b.state && fold(a.city) === fold(b.city);

// "Rio de Janeiro - RJ"
export const areaLabel = ({ state, city }: ServiceArea) => `${city} - ${state}`;

// Adds an area, unless it is already there (a new list: the argument is not changed)
export const addArea = (areas: ServiceArea[], area: ServiceArea) =>
  areas.some((a) => sameArea(a, area)) ? areas : [...areas, area];

export const removeArea = (areas: ServiceArea[], area: ServiceArea) =>
  areas.filter((a) => !sameArea(a, area));

// The state and the city at the end of an address from Google ("Rua X, 12 - Leblon, Rio de Janeiro - RJ, 22430-060, Brasil").
// null when the address does not end that way.
export const areaFromAddress = (address: string): ServiceArea | null => {
  const text = address
    .replace(/,?\s*Brasil$/i, '')
    .replace(/,?\s*\d{5}-?\d{3}$/, '')
    .trim();
  const match = text.match(/,\s*([^,]+?)\s-\s([A-Z]{2})$/);
  if (!match || !STATES.some((state) => state.code === match[2])) return null;
  return { state: match[2], city: match[1].trim() };
};

// The areas of a professional: the saved ones, or Rio de Janeiro for a profile from before they existed
export const areasOf = (professional: { areas?: ServiceArea[] }): ServiceArea[] =>
  professional.areas?.length ? professional.areas : [DEFAULT_AREA];

// The cities of a state that start with the typed text, then the ones that contain it (case and accents ignored)
export const matchingCities = (cities: string[], text: string, limit = 8) => {
  const term = fold(text);
  if (!term) return cities.slice(0, limit);
  const starts = cities.filter((city) => fold(city).startsWith(term));
  const contains = cities.filter(
    (city) => !fold(city).startsWith(term) && fold(city).includes(term),
  );
  return [...starts, ...contains].slice(0, limit);
};

// A key that stands for an area in a filter ("RJ|Rio de Janeiro")
export const areaKey = ({ state, city }: ServiceArea) => `${state}|${city}`;

// The cities where at least one of the professionals works, by name
export const areasWith = (professionals: { areas?: ServiceArea[] }[]): ServiceArea[] => {
  const byKey = new Map<string, ServiceArea>();
  for (const area of professionals.flatMap(areasOf)) {
    if (![...byKey.values()].some((known) => sameArea(known, area))) byKey.set(areaKey(area), area);
  }
  return [...byKey.values()].sort((a, b) => a.city.localeCompare(b.city, 'pt-BR'));
};

// Does the professional work in the city of this key? (the accents and the case of the name do not matter)
export const worksIn = (professional: { areas?: ServiceArea[] }, key: string) => {
  const [state, ...city] = key.split('|');
  return areasOf(professional).some((area) => sameArea(area, { state, city: city.join('|') }));
};

// The key of the city whose professionals the client sees: the first of the wanted keys where someone works, or else the city
// with the most professionals. null when there are no professionals.
export const clientAreaKey = (
  professionals: { areas?: ServiceArea[] }[],
  wanted: (string | null)[],
): string | null => {
  const counts = new Map<string, number>();
  for (const professional of professionals) {
    for (const area of areasOf(professional)) {
      counts.set(areaKey(area), (counts.get(areaKey(area)) ?? 0) + 1);
    }
  }
  for (const key of wanted) {
    if (!key) continue;
    const known = [...counts.keys()].find((k) => sameKey(k, key));
    if (known) return known;
  }
  const busiest = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return busiest[0]?.[0] ?? null;
};

export const areaOfKey = (key: string): ServiceArea => {
  const [state, ...city] = key.split('|');
  return { state, city: city.join('|') };
};
const sameKey = (a: string, b: string) => sameArea(areaOfKey(a), areaOfKey(b));

// The area that a reverse geocoding of Google answers: the city is the "administrative_area_level_2" and the state the
// "administrative_area_level_1" (its short name is the code). null when it is not in Brazil's list.
export const areaFromGeocode = (
  components: { long_name: string; short_name: string; types: string[] }[],
): ServiceArea | null => {
  const city = components.find((c) => c.types.includes('administrative_area_level_2'));
  const state = components.find((c) => c.types.includes('administrative_area_level_1'));
  if (!city || !state || !STATES.some((s) => s.code === state.short_name)) return null;
  return { state: state.short_name, city: city.long_name };
};
