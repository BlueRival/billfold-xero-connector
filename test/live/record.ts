// Records what a live test sends and receives, for diagnosis and as the raw input of recorded
// fixtures. It keeps no headers, and leaves out both bodies of every exchange with a sign-in
// endpoint, so no token is written. Other bodies are kept whole: scrub them before they go
// into the repo. The times show how long after a write a read was sent and answered.

import { appendFile } from 'node:fs/promises';

export interface Exchange {
  readonly request: {
    /** When it was sent, in UTC. */
    readonly at: string;
    readonly method: string;
    readonly url: string;
    readonly body?: string;
  };
  readonly response: {
    /** When the answer began to arrive, in UTC. */
    readonly at: string;
    readonly status: number;
    readonly body: string;
  };
}

/** What the recorder takes from its surroundings. */
export interface Surroundings {
  readonly fetch: typeof globalThis.fetch;
  /** The time, in milliseconds since 1970. */
  readonly now: () => number;
}

const REAL: Surroundings = { fetch: globalThis.fetch, now: Date.now };

/**
 * A fetch that appends each exchange to `path`, one JSON line each. `isSignIn` names the URLs
 * whose answers hold tokens.
 */
export function recordingFetch(
  path: string,
  isSignIn: (url: string) => boolean,
  { fetch, now }: Surroundings = REAL,
): typeof globalThis.fetch {
  return async (input, init) => {
    const sentAt = now();
    const response = await fetch(input, init);
    const answeredAt = now();
    const url = input instanceof Request ? input.url : String(input);
    const secret = isSignIn(url);
    // The body is read once and given again in a new answer. A clone is not safe: Node.js 22.18.0 can
    // lose the body of the first one when the clone is collected.
    const text = secret ? '' : await response.text();
    const body = secret ? undefined : init?.body;
    const exchange: Exchange = {
      request: {
        at: new Date(sentAt).toISOString(),
        method: init?.method ?? 'GET',
        url,
        ...(typeof body === 'string' ? { body } : {}),
      },
      response: {
        at: new Date(answeredAt).toISOString(),
        status: response.status,
        body: text,
      },
    };
    await appendFile(path, `${JSON.stringify(exchange)}\n`, { mode: 0o600 });
    const { status, statusText, headers } = response;
    return secret
      ? response
      : new Response(text === '' ? null : text, {
          status,
          statusText,
          headers,
        });
  };
}
