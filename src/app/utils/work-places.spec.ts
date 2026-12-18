import {
  addressLines,
  hasUnfinishedPlace,
  mapPlaces,
  nearestPlace,
  placesOf,
  toWorkPlaces,
} from './work-places';

const botafogo = { address: 'Rua A - Botafogo', position: { lat: -22.95, lng: -43.18 } };
const recreio = { address: 'Rua B - Recreio', position: { lat: -23.02, lng: -43.46 } };
const pro = { ...botafogo, moreAddresses: [recreio] };

describe('work places', () => {
  it('lists every address, and none for who only goes to the home', () => {
    expect(placesOf(pro)).toEqual([botafogo, recreio]);
    expect(placesOf({ ...pro, serviceMode: 'home' })).toEqual([]);
  });

  it('draws a pin for every address that has a place on the map', () => {
    expect(mapPlaces(pro)).toEqual([botafogo, recreio]);
    const unplaced = { address: 'Rua C', position: { lat: 0, lng: 0 } };
    expect(mapPlaces({ ...pro, moreAddresses: [unplaced] })).toEqual([botafogo]);
  });

  it('writes one line for each address, the closest to the client first', () => {
    const label = (p: { address: string }) => p.address;
    expect(addressLines(pro, null, label)).toEqual([botafogo.address, recreio.address]);
    expect(addressLines(pro, { lat: -23.01, lng: -43.45 }, label)).toEqual([
      recreio.address,
      botafogo.address,
    ]);
    // Who only goes to the home has one line: the label of the profile
    expect(addressLines({ ...pro, serviceMode: 'home' }, null, () => 'Domicílio')).toEqual([
      'Domicílio',
    ]);
  });

  it('takes the address closest to the client', () => {
    expect(nearestPlace(pro, null).address).toBe(botafogo.address);
    expect(nearestPlace(pro, { lat: -23.01, lng: -43.45 }).address).toBe(recreio.address);
  });

  it('saves only the addresses chosen from the suggestions', () => {
    const drafts = [
      { ...botafogo, confirmed: true },
      { address: 'Rua', position: { lat: 0, lng: 0 }, confirmed: false },
    ];
    expect(toWorkPlaces(drafts)).toEqual([botafogo]);
    expect(hasUnfinishedPlace(drafts)).toBe(true);
  });
});
