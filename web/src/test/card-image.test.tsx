import { describe, expect, it } from 'vitest';
import { cardImage } from '../lib/format';

describe('cardImage', () => {
  it('prefers the square thumbnail', () => {
    expect(cardImage({ thumbnailVersion: 't1', bannerVersion: 'b1' })).toEqual({ kind: 'thumbnail', version: 't1' });
  });

  it('falls back to the banner when there is no thumbnail', () => {
    expect(cardImage({ bannerVersion: 'b1' })).toEqual({ kind: 'banner', version: 'b1' });
  });

  it('has no picture when neither was uploaded, so the card shows the category drawing', () => {
    expect(cardImage({})).toBeNull();
  });
});
