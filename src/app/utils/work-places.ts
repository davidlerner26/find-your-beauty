import { Professional, WorkPlace } from '../models/professional';
import { distanceKm, Point } from './geo';

// The professionals that work at an address can have more than one: `address`/`position` is the first one and
// `moreAddresses` has the others. These are the pure rules of the list.

// An address being typed in the form: it only counts once a suggestion was chosen
export type PlaceDraft = WorkPlace & { confirmed: boolean };

export const toPlaceDrafts = (places: WorkPlace[] | undefined): PlaceDraft[] =>
  (places ?? []).map(({ address, position }) => ({
    address,
    position: { ...position },
    confirmed: true,
  }));

// The ones that are saved: chosen from the suggestions
export const toWorkPlaces = (drafts: PlaceDraft[]): WorkPlace[] =>
  drafts
    .filter((draft) => draft.confirmed && draft.address.trim())
    .map(({ address, position }) => ({ address: address.trim(), position }));

// Something was typed and no suggestion chosen yet
export const hasUnfinishedPlace = (drafts: PlaceDraft[]) =>
  drafts.some((draft) => !draft.confirmed && !!draft.address.trim());

type WithPlaces = Pick<Professional, 'serviceMode' | 'address' | 'position' | 'moreAddresses'>;

// All the addresses of a professional (none for one that only goes to the home), the first one first
export const placesOf = (professional: WithPlaces): WorkPlace[] =>
  professional.serviceMode === 'home'
    ? []
    : [
        { address: professional.address, position: professional.position },
        ...(professional.moreAddresses ?? []),
      ].filter((place) => !!place.address);

export const onMap = ({ position }: WorkPlace) => position.lat !== 0 || position.lng !== 0;

// The address closest to the client (the first one when the position of the client is not known)
// The addresses that have a place on the map (the ones to draw as pins); never empty for a professional with an address
export const mapPlaces = (professional: WithPlaces): WorkPlace[] =>
  placesOf(professional).filter(onMap);

// The lines of address of a card: one for each address, the closest to the client first (the order of the profile when the position
// of the client is not known). `label` writes an address; who only goes to the home has one line, the label of the profile.
export const addressLines = (
  professional: WithPlaces,
  user: Point | null,
  label: (professional: WithPlaces) => string,
): string[] => {
  const places = placesOf(professional);
  if (!places.length) return [label(professional)];
  const ordered = user
    ? [...places].sort(
        (a, b) =>
          (onMap(a) ? distanceKm(user, a.position) : Infinity) -
          (onMap(b) ? distanceKm(user, b.position) : Infinity),
      )
    : places;
  return ordered.map((place) => label({ ...professional, address: place.address }));
};

export const nearestPlace = (professional: WithPlaces, user: Point | null): WorkPlace => {
  const first = { address: professional.address, position: professional.position };
  if (!user) return first;
  const located = placesOf(professional).filter(onMap);
  return located.reduce(
    (best, place) =>
      !onMap(best) || distanceKm(user, place.position) < distanceKm(user, best.position)
        ? place
        : best,
    first,
  );
};
