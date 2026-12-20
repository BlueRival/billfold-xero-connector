// Records what a live test sends and receives, for diagnosis and as the raw input of recorded
// fixtures. It keeps no headers, and leaves out both bodies of every exchange with a sign-in
// endpoint, so no token is written. Other bodies are kept whole: scrub them before they go
// into the repo.

import { appendFile } from 'node:fs/promises';

export interface Exchange {
  readonly request: {
    readonly method: string;
    readonly url: string;
    readonly body?: string;
  };
  readonly response: { readonly status: number; readonly body: string };
}

/**
 * A fetch that appends each exchange to `path`, one JSON line each. `isSignIn` names the URLs
 * whose answers hold tokens.
 */
export function recordingFetch(
  path: string,
  isSignIn: (url: string) => boolean,
): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await globalThis.fetch(input, init);
    const url = input instanceof Request ? input.url : String(input);
    const secret = isSignIn(url);
    const text = secret ? '' : await response.clone().text();
    const body = secret ? undefined : init?.body;
    const exchange: Exchange = {
      request: {
        method: init?.method ?? 'GET',
        url,
        ...(typeof body === 'string' ? { body } : {}),
      },
      response: { status: response.status, body: text },
    };
    await appendFile(path, `${JSON.stringify(exchange)}\n`, { mode: 0o600 });
    return response;
  };
}
