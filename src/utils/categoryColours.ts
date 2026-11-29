import type { CrimeCategory } from '../types';

/** Hex colour per crime category, matching the entity graph (drugs rose, arms amber, documents indigo, mule emerald). */
export const CATEGORY_COLOURS: Record<CrimeCategory, string> = {
  DRUGS: '#F43F5E',
  ARMS: '#F59E0B',
  DOCUMENTS: '#818CF8',
  FINANCIAL: '#10B981',
};

/** Colour for "more than one category" or "no category". */
export const MIXED_COLOUR = '#94A3B8';

// Returns the colour for a category, or the mixed/grey colour when there is none.
export function categoryColour(category: CrimeCategory | 'UNCLASSIFIED' | 'MIXED' | null | undefined): string {
  return category && category in CATEGORY_COLOURS ? CATEGORY_COLOURS[category as CrimeCategory] : MIXED_COLOUR;
}
