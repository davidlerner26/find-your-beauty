import { moveItem } from './reorder';

describe('moveItem', () => {
  const list = ['a', 'b', 'c', 'd'];

  it('takes an item to a place, the others move over', () => {
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(list, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(list, 1, 2)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('keeps the list when the item is already there', () => {
    expect(moveItem(list, 2, 2)).toEqual(list);
  });

  it('puts an item past the ends at the end, or at the start', () => {
    expect(moveItem(list, 0, 99)).toEqual(['b', 'c', 'd', 'a']);
    expect(moveItem(list, 3, -5)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('does nothing for an item that is not in the list', () => {
    expect(moveItem(list, 9, 0)).toEqual(list);
    expect(moveItem(list, -1, 0)).toEqual(list);
  });

  it('does not change the list it was given', () => {
    const copy = [...list];

    moveItem(list, 0, 3);

    expect(list).toEqual(copy);
  });
});
