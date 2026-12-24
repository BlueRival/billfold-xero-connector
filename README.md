# @billfold/xero

The Xero connector for [Billfold](https://bluerival.com/oss/billfold). It is not finished: see "Known gaps".

## Register an app at Xero

1. Sign in at https://developer.xero.com/app/manage and create a web app.
2. On the app's Configuration page, add your host's sign-in callback URL as a redirect URI.
3. Generate a client secret and copy it with the client ID.

## Settings

| Key            | What it is                                       |
| -------------- | ------------------------------------------------ |
| `clientId`     | The client ID from the app's Configuration page. |
| `clientSecret` | The client secret from the same page.            |

## Scopes

A sign-in for writing asks for `offline_access`, `accounting.settings`, `accounting.contacts`, `accounting.invoices`,
`accounting.payments`, `accounting.manualjournals` and the four report scopes. A sign-in for reading asks for the
`.read` form of each. A user may grant fewer; the connection then leaves out the record types it cannot read.

One sign-in reaches every organisation the user connected.

## Limits

Billfold keeps each organisation under Xero's limits of 60 calls per minute and 5 at once, and 1,000 calls per day,
the limit of the free plans.

## Live tests

The live tests run the client suite against a Xero demo company, and check that a profit and loss from
1970-01-01 gives the same earlier years as periods of 365 days. They do not run with the unit tests.

```sh
npm run test:live -- test/live/xero
```

They need these environment variables:

| Variable             | What it holds                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| `XERO_CLIENT_ID`     | The client ID of your app.                                                                               |
| `XERO_CLIENT_SECRET` | The client secret of your app.                                                                           |
| `XERO_TENANT_ID`     | The tenant ID of the demo company. Never a real organisation: the tests may write.                       |
| `XERO_TOKENS_FILE`   | The path of a JSON file with the token answer of a sign-in and `obtainedAt`.                             |
| `XERO_RECORD_TO`     | Optional. The path of a file to append each request and answer to, with their times, one JSON line each. |

## Known gaps

- Contacts, invoices, bills, credit notes and vendor credits are read and written. Payments and bill payments are
  read, created and voided. Accounts, items, tax rates, tracking categories and options and manual journals are
  read, not yet written.
- A new payment pays one invoice or bill with its whole amount, and needs the account it is paid from or into.
- A new invoice or bill needs a due date, drafts included. Bills and vendor credits take no line discount. A
  document's memo is not read or written.
- A new posted credit note or vendor credit can be used on invoices or bills as it is created. Where a credit is
  used cannot be changed afterwards, and Xero sets the date of each use.
- Xero gives a contact its customer and supplier roles from the documents it is on, so a new contact has neither
  role and a role cannot be changed. A contact's website and its delivery address are not written.
- A deleted invoice, bill, credit or draft journal is left out of reads. A deleted payment is read as void.
- Refunds of credits, overpayments and prepayments are not read.
- Ledger lines are not read yet. The trial balance, the profit and loss and the balance sheet are read from Xero,
  on the accrual and the cash basis. Billfold computes the aged receivables and payables from the invoices, bills,
  credits and payments it reads, on the accrual basis.
- Outside the US, a profit and loss whose standard layout groups the multi-currency system accounts into one line
  is refused as an invalid answer.
- Deleted invoices, bills, credits and draft journals are listed with the time of the delete.
