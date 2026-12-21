import { describe, expect, it } from '@jest/globals';
import type { BinderCard } from '../db/cards';
import { artOf, closestOffer, looksAlternate, numberKey } from '../catalog/offers';

const card = (overrides: Partial<BinderCard> = {}): BinderCard => ({
  id: 1, game: 'magic', name: 'Fulmine', nameEn: 'Lightning Bolt', nameIt: 'Fulmine', externalId: null, source: 'scryfall',
  language: 'it', setName: 'Masters 25', collectorNumber: '141', rarity: 'common', colors: ['R'], typeLine: 'Instant',
  quantity: 1, condition: 'Near Mint', foil: false, purchasePrice: null, marketValue: null, imageUri: null, createdAt: '',
  ...overrides,
});

const offer = (cents: number, condition: string, language: string, foil = false, extra: Record<string, unknown> = {}) => ({
  price_cents: cents,
  properties_hash: { condition, mtg_language: language, mtg_foil: foil },
  ...extra,
});

describe('closestOffer', () => {
  it('prefers the same language, condition and finish, even when dearer', () => {
    const match = closestOffer(card(), [offer(100, 'Near Mint', 'en'), offer(300, 'Near Mint', 'it'), offer(50, 'Played', 'it')]);
    expect(match).toEqual({ price: 3, exact: true, differences: [] });
  });

  it('falls back to the other finish before another condition', () => {
    const match = closestOffer(card(), [offer(500, 'Near Mint', 'it', true), offer(100, 'Slightly Played', 'it')]);
    expect(match).toEqual({ price: 5, exact: false, differences: ['foil'] });
  });

  it('takes the nearest condition, then English before other languages', () => {
    expect(closestOffer(card(), [offer(100, 'Played', 'it'), offer(200, 'Slightly Played', 'it')])?.differences).toEqual(['SP']);
    expect(closestOffer(card(), [offer(100, 'Near Mint', 'de'), offer(200, 'Near Mint', 'en')])).toEqual({ price: 2, exact: false, differences: ['inglese'] });
  });

  it('picks the cheapest among equally close offers and skips graded copies', () => {
    const match = closestOffer(card(), [offer(400, 'Near Mint', 'it'), offer(10, 'Near Mint', 'it', false, { graded: true }), offer(250, 'Near Mint', 'it')]);
    expect(match?.price).toBe(2.5);
  });

  it('returns null without offers', () => {
    expect(closestOffer(card(), [])).toBeNull();
  });
});

describe('numberKey', () => {
  it('treats language variants and printed totals as the same number', () => {
    expect(numberKey('MAMS-IT040')).toBe(numberKey('MAMS-EN040'));
    expect(numberKey('025/165')).toBe('25');
  });
});

describe('Yu-Gi-Oh! artworks', () => {
  it('reads the artwork from the printing id', () => {
    expect(artOf('48686504:RA04-IT024:Secret Rare')).toBe(1);
    expect(artOf('48686504:RA04-IT024:Secret Rare:a2')).toBe(2);
    expect(artOf(null)).toBe(1);
  });
  it('recognises alternate-art blueprints', () => {
    expect(looksAlternate({ name: 'Aleister the Invoker (Alternate Art)' })).toBe(true);
    expect(looksAlternate({ name: 'Aleister the Invoker', version: 'V.2' })).toBe(true);
    expect(looksAlternate({ name: 'Aleister the Invoker', fixed_properties: { yugioh_version: 'Alt Art' } })).toBe(true);
    expect(looksAlternate({ name: 'Aleister the Invoker' })).toBe(false);
    expect(looksAlternate({ name: 'Sangan', version: 'Version 1' })).toBe(false);
  });
});
