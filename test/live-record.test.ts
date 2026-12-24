import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { recordingFetch } from './live/record';

const API = 'https://api.example.com/items';
const SIGN_IN = 'https://sign-in.example.com/token';

let folder = '';

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'record-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true });
});

// A recorder with a mock network that takes 250 ms to answer, by a mock clock.
function recorder(path: string): typeof globalThis.fetch {
  let now = Date.parse('2026-01-15T09:00:00.000Z');
  return recordingFetch(path, url => url === SIGN_IN, {
    now: () => now,
    fetch: async () => {
      now += 250;
      return await Promise.resolve(new Response('{"id":"1"}'));
    },
  });
}

test('an exchange holds the times of its request and its answer', async () => {
  const path = join(folder, 'exchanges.jsonl');
  const response = await recorder(path)(API, { method: 'POST', body: '{}' });
  expect(await response.text()).toBe('{"id":"1"}');
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
    request: {
      at: '2026-01-15T09:00:00.000Z',
      method: 'POST',
      url: API,
      body: '{}',
    },
    response: {
      at: '2026-01-15T09:00:00.250Z',
      status: 200,
      body: '{"id":"1"}',
    },
  });
});

test('both bodies of an exchange with a sign-in endpoint are left out', async () => {
  const path = join(folder, 'exchanges.jsonl');
  await recorder(path)(SIGN_IN, { method: 'POST', body: 'code=secret' });
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
    request: { at: '2026-01-15T09:00:00.000Z', method: 'POST', url: SIGN_IN },
    response: { at: '2026-01-15T09:00:00.250Z', status: 200, body: '' },
  });
});
