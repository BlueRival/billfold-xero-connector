# @billfold/xero

<img src="https://bluerival.com/oss/billfold/_assets/_mascot/icon_center_300.png" alt="The Billfold emperor penguin" width="180" align="right">

[![Release](https://github.com/BlueRival/billfold-xero-connector/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/billfold-xero-connector/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/billfold-xero-connector/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/billfold-xero-connector)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_billfold-xero-connector&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_billfold-xero-connector)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/billfold-xero-connector/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/billfold-xero-connector)
[![Socket Badge](https://badge.socket.dev/npm/package/@billfold/xero)](https://badge.socket.dev/npm/package/@billfold/xero)

**Reads and writes the books of a Xero organisation through the one interface of Billfold.**

[Documentation](https://bluerival.com/oss/billfold/xero) | [Change log](https://github.com/BlueRival/billfold-xero-connector/blob/main/CHANGELOG.md)

This is the Xero connector for [Billfold](https://bluerival.com/oss/billfold). This is its first release: "Known gaps" lists what it does not do yet.
Billfold is not affiliated with or endorsed by Xero.

- **One export:** the package gives you `xero`, which you pass to the functions of `@billfold/server`.
- **Several organisations:** one sign-in reaches every organisation the user connected.
- **Typed:** ships its types, for `import` and for `require`.

<br clear="right">

## Install

```sh
npm install @billfold/server @billfold/xero
```

Node.js 22.18.0 or newer. The first two numbers of the version must match those of `@billfold/server`.

## Quick start

```ts
import { startSignIn } from '@billfold/server';
import { xero } from '@billfold/xero';

const started = await startSignIn({
  connector: xero,
  options: { clientId: 'your client ID', clientSecret: 'your client secret' },
  access: 'read',
  redirectUri: 'https://app.test/callback',
  state: 'a value that ties the answer to this user',
});
if (started.ok) {
  console.log(started.value.url); // Send the user to this address.
}
```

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
`accounting.payments`, `accounting.manualjournals`, `accounting.banktransactions`, `accounting.attachments` and the report
scopes. A sign-in for reading asks for the `.read` form of each. A user may grant fewer; the connection then leaves out the
record types, or the files, that it cannot read.

One sign-in reaches every organisation the user connected.

## Limits

Billfold keeps each organisation under Xero's limits of 60 calls per minute and 5 at once, and 1,000 calls per day,
the limit of the free plans.

## Webhooks

`readWebhook` of `@billfold/server` reads the webhooks of Xero. Turn them on for the app in the Xero developer portal,
and pass the webhook key shown there as `secret`. Xero sends them for contacts, invoices, bills, credit notes, vendor
credits, payments, bill payments and refunds. A webhook does not say whether a record is a sale or a purchase, so Billfold names
both types. This was tested with the bodies that Xero documents, not yet with a webhook that Xero sent.

## Known gaps

- Contacts, invoices, bills, credit notes and vendor credits are read and written. Payments, bill payments and refunds are
  read, created and voided. Manual journals are read and written. Accounts, items, tax rates, tracking
  categories and tracking options are read and written.
- A new tax rate names a rate that is there, and takes its place in the tax return. Once a record uses a rate, only its name
  can change. A tax rate that is archived cannot be brought back, and a percentage has at most 4 decimals.
- Xero archives a tracking category or option only once a posted record uses it, and keeps at most two categories active.
- A new account needs a code. A bank account, a credit card, and the receivable and payable accounts are not created here:
  Xero wants the number of the first two, which Billfold does not have, and makes the other two itself.
- A new item needs a code, and is neither tracked inventory nor a service: Xero wants an inventory account for the first, and
  has no such type for the second. An item cannot be archived, because Xero only deletes items. A price has at most 4
  decimal places.
- A new payment pays one invoice or bill with its whole amount, and needs the account it is paid from or into.
- A new invoice or bill needs a due date, drafts included. Bills and vendor credits take no line discount. A
  document's memo is not read or written.
- A new posted credit note or vendor credit can be used on invoices or bills as it is created. Where a credit is
  used cannot be changed afterwards, and Xero sets the date of each use.
- Xero gives a contact its customer and supplier roles from the documents it is on, so a new contact has neither
  role and a role cannot be changed. A contact's website and its delivery address are not written.
- A deleted invoice, bill, credit or draft journal is left out of reads. A deleted payment is read as void.
- An overpayment or a prepayment is read as a payment, with what is left of it as `unallocated`. Its bank account is
  not read, and it cannot be created or voided here.
- A refund pays back one credit note, vendor credit, overpayment or prepayment with its whole amount.
- A list of payments or bill payments takes at least three calls: payments, overpayments and prepayments.
- Ledger lines are not read yet. The trial balance, the profit and loss and the balance sheet are read from Xero,
  on the accrual and the cash basis. Billfold computes the aged receivables and payables from the invoices, bills,
  credits, payments and refunds it reads, on the accrual basis, for today or any day before.
- Outside the US, a profit and loss with currency gains takes one more call for each financial year it touches, and
  needs the scope `accounting.reports.trialbalance` too.
- Estimates (quotes in Xero) and purchase orders are read, created, changed and deleted. Neither can be voided. An estimate
  can be written as open, accepted, declined or invoiced, and a purchase order as open or closed (billed in Xero). Each
  line needs a description, a quantity and a unit price. Xero works out the tax of each line, and sets the exchange rate of
  an estimate.
- Bank transactions (spend money and receive money in Xero) are read, created, changed and deleted, not voided. They
  need the scope `accounting.banktransactions`: a user who signed in before version 0.1.2 has to sign in again to grant it.
  Each one needs a contact, takes the currency of its bank account, and takes no line discount. One that is reconciled in
  Xero can be neither changed nor deleted.
- Transfers between two bank accounts are read, created and deleted. Xero changes none. A transfer between accounts in different
  currencies is read with both amounts, and cannot be created. They need the scope `accounting.banktransactions` too.
- Files are listed, downloaded and added on accounts, contacts, invoices, bills, credit notes, vendor credits, manual
  journals, estimates, purchase orders, bank transactions and transfers. A record takes 10 files of up to 10 MB each. Xero cannot delete
  a file through its API, and a file with the name of another one of the record is refused, because Xero would replace that one. They
  need the scope `accounting.attachments`: a user who signed in before version 0.1.3 has to sign in again to grant it. This
  was built from Xero's documentation, and not yet tried on a real organisation.
- Deleted invoices, bills, credits, estimates, purchase orders, bank transactions and draft journals are listed with the time of the
  delete. Deleted transfers are listed without it, because Xero does not give it.

## Versions and Support

| Version | Branch | What to expect                                          |
| ------- | ------ | ------------------------------------------------------- |
| `0.x`   | `main` | A new minor version may change how you use the package. |

## Contribute

[CONTRIBUTING.md](https://github.com/BlueRival/billfold-xero-connector/blob/main/CONTRIBUTING.md) covers how to build
and test the connector, how to open a pull request, who may merge it and how a change is released.

## Security

Report a vulnerability privately as described in
[SECURITY.md](https://github.com/BlueRival/billfold-xero-connector/blob/main/SECURITY.md).

## License

Apache License 2.0. If you need a different license, write to oss@bluerival.com and we will discuss the details.

See [LICENSE](https://github.com/BlueRival/billfold-xero-connector/blob/main/LICENSE) and [NOTICE](https://github.com/BlueRival/billfold-xero-connector/blob/main/NOTICE). Versions up to 0.0.26 keep the MIT
license they were released under.
