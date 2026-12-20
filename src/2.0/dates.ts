// The times of the Accounting API.
// Written from https://developer.xero.com/documentation/api/accounting/requests-and-responses: JSON gives a time as
// `/Date(1439434356790)/`, milliseconds since 1970 in UTC, sometimes followed by an offset such as
// `+0000`. The milliseconds already name the instant, so the offset changes nothing.

const MICROSOFT_DATE = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/;

/** The instant a time of the API names, in ISO 8601, or nothing for a text in another form. */
export function instantFrom(text: string): string | undefined {
  const milliseconds = MICROSOFT_DATE.exec(text)?.[1];
  return milliseconds === undefined
    ? undefined
    : new Date(Number(milliseconds)).toISOString();
}
