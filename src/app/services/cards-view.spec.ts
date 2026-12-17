import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { CardsView } from './cards-view';

describe('CardsView', () => {
  beforeEach(() => localStorage.removeItem('cards-view'));

  it('starts as a list', () => {
    expect(TestBed.inject(CardsView).mode()).toBe('list');
  });

  it('remembers the choice', () => {
    TestBed.inject(CardsView).set('carousel');
    TestBed.resetTestingModule();
    expect(TestBed.inject(CardsView).mode()).toBe('carousel');
  });

  it('ignores a value it does not know', () => {
    localStorage.setItem('cards-view', 'grid');
    expect(TestBed.inject(CardsView).mode()).toBe('list');
  });
});
