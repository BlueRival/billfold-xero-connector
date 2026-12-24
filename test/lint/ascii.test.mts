// The search for characters outside ASCII, run on small pieces of text.

import { describe, expect, it } from 'vitest';
import { nonAsciiLines } from '../../lint/ascii.mts';

// Each character is made from its number here, so that this file has none itself.
const EM_DASH = String.fromCodePoint(0x20_14);
const CURLY_QUOTE = String.fromCodePoint(0x20_19);
const NO_BREAK_SPACE = String.fromCodePoint(0xa0);

describe('nonAsciiLines', () => {
  it('is the number of each line with such a character, counted from 1', () => {
    const text = `one ${EM_DASH} two\nplain\nit${CURLY_QUOTE}s\na${NO_BREAK_SPACE}b`;
    expect(nonAsciiLines(text)).toEqual([1, 3, 4]);
  });

  it('refuses a control character', () => {
    expect(nonAsciiLines(`a${String.fromCodePoint(0)}b`)).toEqual([1]);
  });

  it('accepts every character of a keyboard, tabs and line breaks', () => {
    expect(nonAsciiLines('\tAz09 ~!@#$%^&*()_+{}|:"<>?`\r\n')).toEqual([]);
  });
});
