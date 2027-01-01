# Change log

## 0.1.5 - 2027-01-01

- SECURITY.md says that version 0 is strictly for non-production use, and that all our software is used at your own risk and has no warranty.
- SECURITY.md no longer promises a time for an answer or a fix for version 0.

## 0.1.4 - 2026-12-29

- `books.transfers` reads, creates and deletes transfers between two bank accounts. Xero changes none.
- Needs `@billfold/server` 0.1.5 or later.

## 0.1.3 - 2026-12-28

- Files attached to records can be listed, downloaded and added: on accounts, contacts, invoices, bills, credit notes, vendor credits, journal entries, estimates, purchase orders and bank transactions.
- New sign-ins ask for the scope `accounting.attachments`. Earlier sign-ins keep working as before, and have files after the user signs in again.
- Needs `@billfold/server` 0.1.4 or later.

## 0.1.2 - 2026-12-28

- Added: bank transactions are read, created, changed and deleted. They need the new scope `accounting.banktransactions`: users who signed in before this version sign in again to grant it.
- Changed: needs `@billfold/server` 0.1.3 or later.

## 0.1.1 - 2026-12-28

- Estimates (quotes in Xero) and purchase orders can be read, created, changed and deleted.
- The connector needs `@billfold/server` 0.1.2 or later in 0.1.

## 0.1.0 - 2026-12-28

- First release for use. It needs `@billfold/server` 0.1. Before 1.0.0 a new minor version may change how you use it, and a new revision does not.

## 0.0.27 - 2026-12-28

- The license is now the Apache License 2.0, which includes a patent grant. It was MIT. Versions up to 0.0.26 keep the MIT license.

## 0.0.26 - 2026-12-28

- Internal: the aged reports of past days were compared with those of Xero.

## 0.0.25 - 2026-12-28

- Tax rates can be created and changed. Once a record uses a rate, only its name can change. An archived rate cannot be brought back.
- A tax rate that was deleted in Xero is read as archived. It was left out before, so an old document could name a rate that was not found.

## 0.0.24 - 2026-12-27

- Internal: Codecov checks the coverage floor of 90 percent.

## 0.0.23 - 2026-12-27

- The aged receivables and payables can be made for a past day.
- An allocation of an overpayment or a prepayment has the day it was used.

## 0.0.22 - 2026-12-27

- Added: read, create and void refunds of credit notes, vendor credits, overpayments and prepayments.
- Needs `@billfold/server` 0.0.83 or newer.

## 0.0.21 - 2026-12-27

- Added: create, rename, archive and restore tracking categories and tracking options. Xero allows two active categories.
- Needs `@billfold/server` 0.0.80 or newer.

## 0.0.20 - 2026-12-27

- Internal: no test calls the vendor.

## 0.0.19 - 2026-12-27

- Internal: coverage has a floor of 90 percent, and the tests are no longer counted.

## 0.0.18 - 2026-12-27

- Internal: the live tests use the shared helpers of the testkit.

## 0.0.17 - 2026-12-27

- Internal: the recorder of the live tests reads an answer once.

## 0.0.16 - 2026-12-27

- Accounts can be created, changed, archived and brought back.
- Items can be created and changed.

## 0.0.15 - 2026-12-27

- Overpayments and prepayments are read as payments and bill payments.

## 0.0.14 - 2026-12-27

- Internal: Bump oxlint from 1.98.0 to 1.99.0

## 0.0.13 - 2026-12-27

- Internal: releases wait for the check of SonarQube Cloud.

## 0.0.12 - 2026-12-27

- Internal: the notes on Xero's API hold what calls to a demo company showed.

## 0.0.11 - 2026-12-27

- Added: read the webhooks of Xero with `readWebhook`.

## 0.0.10 - 2026-12-27

- Added: a create takes a `key`, so it can be sent again without a second record.

## 0.0.9 - 2026-12-27

- Internal: the size and complexity limits apply to all of the code.

## 0.0.8 - 2026-12-27

- Internal: the documents say who may approve a pull request.

## 0.0.7 - 2026-12-27

- Internal: use v0.0.8 of the shared release workflow.

## 0.0.6 - 2026-12-27

- Internal: the real run installs what its script needs.

## 0.0.5 - 2026-12-24

- Journal lines have `taxAmount`, and journal entries with tax balance.
- Xero: a journal entry made with tax included shows amounts without tax.

## 0.0.4 - 2026-12-24

- Xero: the profit and loss and the trial balance work for organisations outside the US that have currency gains.

## 0.0.3 - 2026-12-24

- Core is now the npm package `@billfold/server`. Install it and import from it. The package `billfold` still works: it gives you everything from `@billfold/server`.

## 0.0.2 - 2026-12-24

- Internal: the live tests record the times of their requests and answers.
