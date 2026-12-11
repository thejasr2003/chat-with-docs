import { describe, it, expect } from 'vitest';
import { quoteIsInSource, unsupportedNumbers } from '../src/rag/verify';

const source = `| Region | FY2024 | FY2025 | Change |
| Central | 38.7 | 36.1 | -6.7% |
Central region revenue declined because the Leipzig hub closed for renovation.`;

describe('quote verification (R1)', () => {
  it('accepts exact quotes, ignoring case, spacing, smart quotes and table pipes', () => {
    expect(quoteIsInSource('Central region revenue declined', source)).toBe(true);
    expect(quoteIsInSource('CENTRAL   region\nrevenue declined', source)).toBe(true);
    expect(quoteIsInSource('Central 38.7 36.1 -6.7%', source)).toBe(true);
    expect(quoteIsInSource('“Central region revenue declined”', source)).toBe(true);
  });

  it('accepts fragments joined by an ellipsis only if each appears in order', () => {
    expect(quoteIsInSource('Central region revenue ... closed for renovation', source)).toBe(true);
    expect(quoteIsInSource('closed for renovation ... Central region revenue', source)).toBe(false);
  });

  it('rejects paraphrases, invented text and trivially short quotes', () => {
    expect(quoteIsInSource('Central revenue fell because of renovation', source)).toBe(false);
    expect(quoteIsInSource('revenue increased sharply', source)).toBe(false);
    expect(quoteIsInSource('the', source)).toBe(false);
  });
});

describe('number grounding (R1)', () => {
  it('flags numbers in the answer that no cited source contains', () => {
    expect(unsupportedNumbers('Central fell to 36.1 [1].', [source])).toEqual([]);
    expect(unsupportedNumbers('Central fell to 35.9 [1].', [source])).toEqual(['35.9']);
    expect(unsupportedNumbers('It has 1,204 pallets [2].', ['1204 pallets'])).toEqual([]);
  });
});
