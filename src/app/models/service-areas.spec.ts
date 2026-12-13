import {
  addArea,
  areaFromAddress,
  areaKey,
  areasWith,
  worksIn,
  areaLabel,
  areasOf,
  DEFAULT_AREA,
  matchingCities,
  removeArea,
} from './service-areas';

describe('areaFromAddress', () => {
  it('reads the city and the state at the end of an address from Google', () => {
    expect(
      areaFromAddress('Rua das Flores, 100 - Botafogo, Rio de Janeiro - RJ, 22250-040, Brasil'),
    ).toEqual({ state: 'RJ', city: 'Rio de Janeiro' });
    expect(areaFromAddress('Av. Paulista, 1000 - Bela Vista, São Paulo - SP, 01310-100')).toEqual({
      state: 'SP',
      city: 'São Paulo',
    });
    expect(areaFromAddress('Rua A, 1 - Centro, Niterói - RJ')).toEqual({
      state: 'RJ',
      city: 'Niterói',
    });
  });

  it('is null when the address does not end with a city and a state', () => {
    expect(areaFromAddress('Rua A, 1')).toBeNull();
    expect(areaFromAddress('Rua A, 1 - Centro, Cidade - XX')).toBeNull();
    expect(areaFromAddress('')).toBeNull();
  });
});

describe('areas list', () => {
  const rio = { state: 'RJ', city: 'Rio de Janeiro' };

  it('does not add the same city twice, whatever the accents and the case', () => {
    expect(addArea([rio], { state: 'RJ', city: 'rio de janeiro' })).toEqual([rio]);
    expect(addArea([rio], { state: 'SP', city: 'Rio de Janeiro' })).toHaveLength(2);
  });

  it('removes one', () => {
    expect(removeArea([rio, { state: 'RJ', city: 'Niterói' }], rio)).toEqual([
      { state: 'RJ', city: 'Niterói' },
    ]);
  });

  it('writes the city and the state', () => {
    expect(areaLabel(rio)).toBe('Rio de Janeiro - RJ');
  });

  it('takes a profile without areas as Rio de Janeiro', () => {
    expect(areasOf({})).toEqual([DEFAULT_AREA]);
    expect(areasOf({ areas: [] })).toEqual([DEFAULT_AREA]);
    expect(areasOf({ areas: [{ state: 'SP', city: 'Santos' }] })).toEqual([
      { state: 'SP', city: 'Santos' },
    ]);
  });
});

describe('matchingCities', () => {
  const cities = ['Niterói', 'Nova Iguaçu', 'Angra dos Reis', 'Rio das Ostras'];

  it('puts the ones that start with the text first, ignoring accents', () => {
    expect(matchingCities(cities, 'niter')).toEqual(['Niterói']);
    expect(matchingCities(cities, 'rio')).toEqual(['Rio das Ostras']);
    expect(matchingCities(cities, 'reis')).toEqual(['Angra dos Reis']);
  });

  it('limits the list when nothing is typed', () => {
    expect(matchingCities(cities, '', 2)).toEqual(['Niterói', 'Nova Iguaçu']);
  });
});

describe('areasWith', () => {
  it('lists each city once, by name, and counts a profile without areas as Rio de Janeiro', () => {
    expect(
      areasWith([
        {},
        { areas: [{ state: 'SP', city: 'Santos' }] },
        {
          areas: [
            { state: 'RJ', city: 'rio de janeiro' },
            { state: 'MG', city: 'Belo Horizonte' },
          ],
        },
      ]),
    ).toEqual([
      { state: 'MG', city: 'Belo Horizonte' },
      { state: 'RJ', city: 'Rio de Janeiro' },
      { state: 'SP', city: 'Santos' },
    ]);
  });

  it('knows who works in the city of a key', () => {
    expect(worksIn({}, areaKey(DEFAULT_AREA))).toBe(true);
    expect(worksIn({ areas: [{ state: 'SP', city: 'São Paulo' }] }, 'SP|Sao Paulo')).toBe(true);
    expect(worksIn({ areas: [{ state: 'SP', city: 'São Paulo' }] }, 'RJ|São Paulo')).toBe(false);
  });
});
