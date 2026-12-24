// The check of the files in the packed package, on made-up lists.

import { describe, expect, it } from 'vitest';
import { packProblems } from '../../bin/pack-rules.mts';

const MANIFEST = {
  files: ['dist'],
  exports: {
    '.': {
      import: { types: './dist/index.d.mts', default: './dist/index.mjs' },
      require: { types: './dist/index.d.ts', default: './dist/index.js' },
    },
    './package.json': './package.json',
  },
};

const PACKED = [
  'LICENSE',
  'README.md',
  'package.json',
  'dist/index.d.mts',
  'dist/index.mjs',
  'dist/index.d.ts',
  'dist/index.js',
  'dist/model/money.js',
];

describe('packProblems', () => {
  it('finds nothing in a package that holds what it exports and nothing else', () => {
    expect(packProblems(PACKED, MANIFEST)).toEqual([]);
  });

  it('finds a file outside the allow list', () => {
    expect(packProblems([...PACKED, 'src/index.ts', '.env'], MANIFEST)).toEqual(
      [
        'src/index.ts is in the package, but "files" does not allow it.',
        '.env is in the package, but "files" does not allow it.',
      ],
    );
  });

  it('does not take a name that only starts like an allowed folder', () => {
    expect(packProblems([...PACKED, 'dist-old/index.js'], MANIFEST)).toEqual([
      'dist-old/index.js is in the package, but "files" does not allow it.',
    ]);
  });

  it('finds an exported file that is not in the package', () => {
    const packed = PACKED.filter(file => file !== 'dist/index.d.ts');
    expect(packProblems(packed, MANIFEST)).toEqual([
      '"exports" names ./dist/index.d.ts, but it is not in the package.',
    ]);
  });

  it('allows a file that "files" names by itself', () => {
    const manifest = { ...MANIFEST, files: ['dist', 'NOTICE'] };
    expect(packProblems([...PACKED, 'NOTICE'], manifest)).toEqual([]);
  });
});
