# Decisions for the Xero connector

What is decided for Xero, and what is not settled yet. The design of the library, the contract that a connector keeps
and the unified model are in the core repository, https://github.com/BlueRival/billfold, under `.agents/`.

- Notes: `vendor.md`.
- Auth: OAuth 2.0 authorization code with PKCE supported. One token reaches every organisation the user connected:
  several companies per sign-in. Tenants from the connections endpoint. Every call sends the `xero-tenant-id` header from
  the connection's tenant id. Refresh token rotates on every refresh (`every_refresh`).
- First adapter: `2.0` (path `api.xro/2.0`).
- Contacts: one Contact with customer and supplier flags: `contactRoles: combined`.
- Objects: Accounts, Contacts, Items, TaxRates (read), TrackingCategories with options, Invoices (ACCREC
  invoice, ACCPAY bill), CreditNotes (ACCRECCREDIT credit note, ACCPAYCREDIT vendor credit), Payments (split into
  Payment and BillPayment by invoice type), ManualJournals.
- Sync: `If-Modified-Since` header (`reliable` for the documented objects). Deleted and voided documents appear as
  statuses, so `listDeleted` for documents filters `DELETED` status by modified date; voided ones are updates.
- Concurrency: none: `optimisticConcurrency: false`.
- Reports: native trial balance, profit and loss and balance sheet. Aged receivables and payables are computed by
  core, decided 2026-12-20 (BlueRival/billfold#93): `AgedReceivablesByContact` and `AgedPayablesByContact` require `contactID`, so a
  native report is one call per contact, and for a past day every contact, since which contacts had a balance then is
  not known; 600 contacts would take 10 minutes at 60 calls per minute. Core computes aging from the invoices, credit
  notes, payments and contacts (bills, vendor credits, bill payments), which take a few paged calls. Only the accrual
  basis is offered for them. The sign-in no longer asks for `accounting.reports.aged.read` or
  `accounting.reports.balancesheet.read`, since nothing reads those reports. Ledger lines from the Journals endpoint, which needs an Advanced plan
  partner tier: without it, inspection leaves `ledger_line` and the computed reports out of the capabilities.
- Aged reports of past days, decided 2026-12-27 (issue 42): `anyDay` is true for both. Every change of a balance is a
  record with a day: payments, the allocations of credit notes, overpayments and prepayments (the OpenAPI file requires
  their `Date`), and refunds. Core checks each balance against them and refuses the report when one does not add up.
  - Compared by hand with `AgedReceivablesByContact` and `AgedPayablesByContact` in the UK demo company on 2026-12-28 (issue 44), for
    2026-10-31 and 2026-11-30 and each of its 76 contacts: the same to the cent, but for foreign documents. Xero values those at
    the rate of the day, and Billfold at the rate of the document. The totals differ from the trial balance of Xero on
    2026-11-30 by that alone.
  - The `date` of those two reports of Xero takes back later payments and credits, and still lists documents dated after it.
    Those rows were left out to compare.
- Limits: 60 per minute per tenant, 5 concurrent per tenant, 5,000 per day per tenant (declared), app-wide minute
  limit (declared).
- Reads, settled against the demo company on 2026-12-20:
  - `If-Modified-Since` is inclusive and counts whole seconds. The connector sends the floored second of
    `modifiedSince` and drops older records itself. Accounts, Contacts and Items take it; TaxRates and
    TrackingCategories do not, so they declare `modifiedSince: none`.
  - Only Contacts pages (`page`, `pageSize`, `pagination.pageCount`). Accounts, Items, TaxRates and TrackingCategories
    answer every record in one call.
  - TaxRates answers booleans and numbers, not the strings of the docs example. A tax rate's id is its `TaxType`.
  - `GET Contacts/{x}` and `Items/{x}` also resolve a contact number or an item code, so an id that is not a UUID
    answers `not_found` without a call.
  - Items name their accounts by code; the connector reads Accounts first to turn codes into ids. The purchase account
    of a tracked item is its `COGSAccountCode`.
  - An option of an archived tracking category is archived.
  - The token answer carries `scope`; inspection leaves out the record types whose scope was not granted.
- Documents (invoice, bill, credit note, vendor credit), decided 2026-12-20:
  - Each kind is read from its endpoint (`Invoices` or `CreditNotes`) with `where=Type=="<type>"` and `unitdp=4`. The
    Xero OpenAPI spec (`xero_accounting.yaml`) lists `unitdp` on all four document reads; the demo company accepts it on
    `CreditNotes` but holds only two-place amounts, so its effect there is unproven.
  - A read by id of a document of another kind answers `not_found`.
  - Statuses: `DRAFT` draft, `SUBMITTED` awaiting_approval, `AUTHORISED` open, `PAID` closed, `VOIDED` void. A `DELETED`
    document is left out of reads.
  - A void document reads with `balance` 0, since nothing is due on it and no credit is left to use (BlueRival/billfold#132). Xero gave
    a voided invoice AmountDue 0 in a list and its total when read by id, and a voided bill the same (live run).
  - `exchangeRate` is `1 / CurrencyRate`, because Xero gives units of the document's currency per unit of the base
    currency. Amounts become minor units; an amount with more places than its currency has refuses the record.
  - Lists name a line's tracking option by its name only. When a line has no option id, one read of
    `TrackingCategories` with `includeArchived=true` gives the id, matched within the category ignoring case. A name
    that matches no option, or two, refuses the record (`response_invalid`).
  - Scopes: the document types need `accounting.invoices` and `accounting.settings`, because that tracking read needs
    `accounting.settings`. Without it they are left out of the capabilities, so no read fails on a scope the
    capabilities did not ask for (BlueRival/billfold#83).
  - Credit allocations marked `IsDeleted` are left out.
  - `memo`, `createdAt` and `version` are not read; `lines.discountPercent` is read on sales only.
- Payments (payment, bill payment), decided 2026-12-20:
  - Each kind is read from `Payments` with `where=PaymentType=="<type>"`, one of the optimised filters on the
    payments page: `ACCRECPAYMENT` is a payment, `ACCPAYPAYMENT` a bill payment. A read by id of another type answers
    `not_found`.
  - Refunds (`refund`, `vendor_refund`), decided 2026-12-27 (issue 39) from the payments page and calls to the UK demo company:
    - They are the six payment types that the types page marks "Refund": `ARCREDITPAYMENT`, `AROVERPAYMENTPAYMENT` and
      `ARPREPAYMENTPAYMENT` for a customer, and the same with `AP` for a vendor. One filter takes the three of a side,
      joined with `OR`.
    - A list and a read by id name what is paid back as `Invoice`, with its own id as `InvoiceID`. The answer to a create
      names it as `CreditNote`, `Overpayment` or `Prepayment`, as the page shows.
    - A refund pays back one record with its whole amount, like a payment. It is voided by `Status` `DELETED`, and what is
      left of the credit then goes up again.
    - A new one is checked before it is sent: the record is there and of this side, has the same contact and currency, and
      has enough left.
    - Only an overpayment or a prepayment can be paid back, not a payment of an invoice or a bill.
    - They need the scope `accounting.invoices` too, because a new one reads the credit note.
  - Overpayments and prepayments, decided 2026-12-26 (issue 16) from calls to the UK demo company:
    - Each is a payment (`RECEIVE-`) or a bill payment (`SPEND-`) with the id `overpayment:<id>` or
      `prepayment:<id>`. `amount` is `Total`, `unallocated` is `RemainingCredit`, `allocations` are the documents it was
      used on. After a refund, `amount` is more than `unallocated` and the allocations together.
    - `AROVERPAYMENT` and `ARPREPAYMENT` count as `RECEIVE-`, and `APOVERPAYMENT` and `APPREPAYMENT` as `SPEND-`. The
      endpoints answered only the `RECEIVE-` and `SPEND-` names; the payment that refunded an overpayment called it
      `AROVERPAYMENT`.
    - A list gives `CurrencyRate` for a foreign currency only, so a missing one is 1.
    - A list reads `Payments`, `Overpayments` and `Prepayments`, one after the other.
    - They cannot be voided: the API answers that the type "is not valid for an update". The status `VOIDED` is mapped
      from the documentation and was not seen in an answer.
    - The computed aged reports count what is left of both. Xero's balance sheet counts an overpayment in the
      receivable or payable account, but a prepayment in the account that its line names, so the two can differ by the
      prepayments. They also differ because the balance sheet values foreign balances at the rate of the day.
  - The payment pays the one document named in `Invoice`, in full: one allocation of `Amount`, and `unallocated` 0.
    `contactId` and `currency` are the document's, because "Amount" is "in the currency of the Invoice".
  - `AUTHORISED` is posted and `DELETED` void. The demo company answered 20 `DELETED` payments in a plain list, so
    deleted payments are listed.
  - `exchangeRate` is `1 / CurrencyRate`, as for documents. `BankAmount` is not read.
  - `memo`, `createdAt` and `version` are not read.
  - Writes (BlueRival/billfold#113): `PUT Payments` creates a posted payment; "Payments cannot be modified, only created and
    deleted". Void is `POST Payments/{id}` with `{"Status":"DELETED"}`, after a read so an unknown id answers
    `not_found`. There is no update and no delete.
  - A new payment pays one document with its whole amount: `allocations` has `maxItems: 1` and
    `allocations.amount` `equals: 'amount'`. `accountId` is required: without it Xero answers "You must specify an
    Account code or Account ID for the payment" (sandbox, 2026-12-20). `Reference` holds 4000 characters: 5,000 were
    refused with "The payment reference cannot be more than 4000 characters long" (sandbox, 2026-12-20).
  - Xero takes the contact and the currency from the document, so the create first reads the document from
    `Invoices/{id}`. A document of the other type counts as missing. A missing document is `rejected` (`other`) at
    `allocations.0.documentId`; another contact is `rejected` at `contactId`; another currency at `currency`; an
    amount over `AmountDue` is `rejected` (`over_allocated`) at `allocations.0.amount`. Xero refuses an amount over
    the outstanding amount with a validation error (sandbox, 2026-12-20), which the read turns into the unified
    reason. Nothing is sent until these pass.
  - Deleting a deleted payment is a validation error, `rejected` (sandbox, 2026-12-20).
- Manual journals (journal entry), decided 2026-12-20:
  - Read from `ManualJournals` with paging, which returns every line of each journal.
  - `DRAFT` is draft, `POSTED` posted and `VOIDED` void. `DELETED` ("A Deleted Draft ManualJournal") is left out;
    any other status is left out too.
  - A manual journal names no currency, so `currency` is the organisation's `BaseCurrency`, read once for each answer
    that holds a journal. Inferred, not proven: the ManualJournal schema has no currency field and no rate. The
    `Journals` endpoint, which would prove it, answered 401 `AuthorizationUnsuccessful` to the demo connection.
  - A positive `LineAmount` is a debit and a negative one a credit ("Debits are positive, credits are negative
    value"); the demo company's lines balance that way. A line with `LineAmount` 0, such as a blank line, is left
    out.
  - `memo` is `Narration`; `taxRateId` is `TaxType`, as for document lines. Tracking named by option name is turned
    into ids as for documents.
  - Not read: `number`, `exchangeRate`, `createdAt`, `version`, line ids and line contacts, which Xero does not give.
  - A write with lines sends LineAmountTypes, decided 2026-12-20 (BlueRival/billfold#129): `Exclusive` when a line names a tax rate,
    with TaxType NONE on the lines that name none, else `NoTax`. Under the default, NoTax, Xero refused a taxed line
    and read OUTPUT back as NONE (live run). A draft sent Exclusive was accepted and kept each `LineAmount`, which is
    the amount posted to the account, as the unified line amount is (sandbox call).
  - Delete reads the journal first and answers its `not_found`, then posts Status DELETED. Xero answers the deleted
    draft, which reads as not found, so only that answer's `not_found` is success, as for documents (BlueRival/billfold#131).
- Deleted records, decided 2026-12-20 (BlueRival/billfold#85):
  - Invoices, bills, credit notes, vendor credits and manual journals list their deleted records. Each asks its list
    endpoint for `where=<type filter> AND Status=="DELETED"` (manual journals: `Status=="DELETED"`), with paging and
    `If-Modified-Since` set to `since`. `deletedAt` is `UpdatedDateUTC`.
  - Proven by calls to the demo company: a draft invoice, a draft vendor credit and a draft manual journal, each
    deleted by posting `Status` `DELETED`, came back with that status and an `UpdatedDateUTC` at the time of the
    delete; the filter with the header answered just those records; a read by id still answered 200.
  - No `deletedWithinDays`: Xero keeps deleted records and offers no hard delete of them (vendor note). Inferred from
    the docs, not proven over time.
  - Payments list no deleted records: a deleted payment is read as void.
  - Scopes: `journal_entry` needs `accounting.manualjournals` and `accounting.settings`, because every read also
    reads the Organisation.
- Native trial balance and profit and loss, decided 2026-12-20 (BlueRival/billfold#87):
  - Both are read from `Reports/TrialBalance` and `Reports/ProfitAndLoss`, on both bases: `paymentsOnly=true` for
    cash. The profit and loss also sends `standardLayout=true`, so no custom layout changes its rows.
  - An account row is a `Row` whose first cell has an attribute with `Id` `account`; its `Value` is the AccountID.
    Rows without one (Gross Profit, Net Income, totals) are skipped. Empty cells are zero.
  - Trial balance: the balance is YTD Debit less YTD Credit. Xero folds the net income of every earlier fiscal year
    into retained earnings and resets income and expense at the fiscal year start, proven on the demo company
    (retained earnings equalled the earlier year's profit). The connector undoes this as QuickBooks does: it reads
    the profit and loss from 1970-01-01 to the day before `fiscalYearStart`, adds it back to each account and takes
    it out of the one `SystemAccount` `RETAINEDEARNINGS` account. Any other number of such accounts is
    `response_invalid`.
  - Profit and loss: shown as the statement reads, so the amount of an account of class `REVENUE` is turned to a
    credit. A period over 365 days is refused by Xero (400, ErrorNumber 10), so the connector reads it in windows of
    at most 365 days, in order, and adds them up.
  - Each report also reads the Organisation (home currency) and Accounts (classes, retained earnings), so each needs
    its report scope and `accounting.settings`; the trial balance also needs `accounting.reports.profitandloss` for
    the earlier years. `inspect` leaves out a report whose scopes were not granted.
  - The 1970-01-01 exception to the 365-day limit is not documented. It is confirmed by calls
    (BlueRival/billfold#89): on the demo company on 2026-12-20, the retained earnings of the
    balance sheet, read in one call from 1970-01-01, equalled the net income of the same years read in periods of
    365 days, and was not zero.
  - Accepted limit, decided 2026-12-25 (issue 9): transactions dated before 1970 are not in the earlier years.
  - Currency gains, settled with calls on a UK demo company on 2026-12-23 (BlueRival/billfold#88). Outside the US the profit and loss
    has one row, `FXGROUPID`, for the accounts with the `SystemAccount` `BANKCURRENCYGAIN`, `REALISEDCURRENCYGAIN`
    and `UNREALISEDCURRENCYGAIN`. It reads as an expense, so a gain is negative. The trial balance has a row for each
    of the three. The connector splits the row with the trial balance of the last day of the period and of the end of
    each financial year before it, less the one of the day before the period starts, and stops at a trial balance
    without rows, which is before the first transaction. In seven periods the parts came to the row to the cent. A
    difference of more than two minor units for each financial year is `response_invalid`; that allowance for
    rounding is a guess, no such difference was seen.
  - So a period with that row takes one more call for each financial year it touches, and the trial balance one more
    for each earlier year with transactions. The profit and loss needs `accounting.reports.trialbalance` too.
- Native balance sheet, decided 2026-12-20 (BlueRival/billfold#91):
  - Xero's `Reports/BalanceSheet` is for the end of the month of the date given (reports page: "Returns a balance
    sheet for the end of the month of the specified date"), so it cannot answer for any day. The balance sheet is
    read from the same two calls as the trial balance: the trial balance of `asOf`, and the profit and loss from
    1970-01-01 to the day before `fiscalYearStart`.
  - Accounts of class `ASSET`, `LIABILITY` and `EQUITY` are the balances. The net income of earlier years comes out
    of the retained earnings account into `retainedEarnings`, so what was posted to that account itself stays as its
    balance, as QuickBooks does. `currentYearEarnings` is the credit balance of the `REVENUE` and `EXPENSE`
    accounts on the trial balance of the day, which Xero resets at the fiscal year start.
  - Proven on the demo company at 2026-12-31: the asset, liability and equity rows of the trial balance were those of
    the BalanceSheet report, and its income and expense rows came to its Current Year Earnings row.
  - It needs `accounting.reports.trialbalance`, `accounting.reports.profitandloss` and `accounting.settings`, not
    `accounting.reports.balancesheet`.
- Create with a key: the host's key is the `Idempotency-Key`. Xero keeps it for 6 minutes from the first call, and
  `createKeySeconds` is 300, which leaves a minute for the reads and waits of the create that is sent again.
  - A credit that is used on documents takes several requests. Each allocation has the key, a dot and its place. A host's
    key has no dot, so none can be the same.
  - A payment or a used credit sent again looks like too much, because the first one lowered what its documents owe. So
    before it is refused, its key is sent with an empty body. A key that was used gives 400 "is used with a different
    request", and the create is then sent as it is. A new one gives `NoDataProcessedException` and makes nothing (demo
    company, 2026-12-25).
  - When an allocation is not answered, a credit made with a key is not voided: the host sends the create again, and that
    finishes it. Xero would answer for a voided credit as it was at first, so the host would take it for a good one.
- Contact writes, decided 2026-12-20 (BlueRival/billfold#98):
  - Create is `PUT Contacts`. Update is `POST Contacts/{id}`, after a read of the contact: a POST to an id that no
    contact has creates one (sandbox call: it answered 400 "Contact name cannot be empty"). Both answer the whole
    contact. Every write without a key from the host sends a new `Idempotency-Key`, so a retry never writes twice; writes are `retrySafe`.
  - Written: name, firstName, lastName, email, taxNumber, currency, accountNumber, phone (the DEFAULT phone, sent
    whole), status (`ContactStatus`), addresses. Limits from the contacts page: name, firstName, lastName and email
    255; taxNumber, accountNumber and phone 50; address lines 500, city and region 255, postalCode and country 50.
  - Roles: Xero sets IsCustomer and IsSupplier from the documents a contact is on ("Cannot be set via PUT or POST";
    a PUT with IsCustomer was dropped without an error). So `isCustomer` and `isVendor` are required on create with
    the one value `false`, and never updated. The website is read only: Xero dropped it without an error.
  - Addresses: kinds `billing` (POBOX) and `other` (STREET); DELIVERY "is not valid for Contacts", so `shipping` is
    not written. Xero merges an address field by field and an empty value clears a field, so both types are sent
    whole, empty where the unified address has none, and the list sent replaces the one there.
  - A name another active contact holds is refused with 400 "...already assigned to another contact...", read as
    `rejected`. The name of an archived contact is accepted on create and on update (sandbox calls).
  - Read back in the order of their kinds (billing, shipping, other), as the unified model says; Xero sends STREET
    before POBOX.
  - Status: a contact can be archived, never brought back, so `status` is written with the one value `archived`.
    Xero refuses any change to an archived contact: "Archived contacts cannot currently be edited via the API"
    (sandbox call), read as `rejected`.
  - An account number another contact holds, archived ones included, is refused: "The Account Number already exists"
    (sandbox call), read as `rejected`.
- Document writes (invoices, bills, credit notes, vendor credits), decided 2026-12-20 (BlueRival/billfold#106):
  - Create is `PUT Invoices` or `PUT CreditNotes` with the Type of the kind; update is `POST {path}/{id}`, after a
    read of the document. Every write sends `unitdp=4` and a new `Idempotency-Key`; writes are `retrySafe`.
  - `post` true sends Status AUTHORISED, false sends DRAFT. Void posts Status VOIDED, after a read (Xero refuses
    VOIDED on a draft with 400 "Invoice not of valid status for modification", read as `rejected`). Delete posts
    Status DELETED after a read; Xero answers the deleted document, which reads as not found, so that answer is
    success. A document already deleted gives `not_found`.
  - Written: number (255), contactId, issueDate, dueDate, currency, exchangeRate (sent as CurrencyRate, foreign per
    base, so 1/exchangeRate), taxMode (LineAmountTypes Exclusive, Inclusive, NoTax), reference (255), lines:
    description (4000), item, accountId (AccountID), quantity, unitPrice, discountPercent (DiscountRate), amount,
    taxRateId (TaxType), taxAmount, tracking by category and option ids (Xero adds the names).
  - Under NoTax a line without a taxRateId sends TaxType NONE, decided 2026-12-20 (BlueRival/billfold#128). Without it Xero applies the
    default tax type of the line's account and refuses it: "The TaxType code TAX002 cannot be used when Line Amount
    Types is set to NoTax" (live run). A draft with NONE on each line was accepted (sandbox call). The types page
    lists NONE as system defined in the Global, US, NZ and UK versions. On update the mode in effect is the change's,
    else the document's. Unsettled: the Australian version has no NONE (it has BASEXCLUDED); settle it with an
    Australian organisation under issue 11.
  - An item is sent by its code: Xero dropped `Item: {ItemID}` without an error and kept ItemCode (sandbox call). The
    connector reads each distinct item once (`GET Items/{id}`); an id no item has is `rejected` at
    `lines.N.itemId`.
  - Xero refuses an AUTHORISED invoice or bill without a DueDate (400 "The document DueDate field must be
    specified."). A field case cannot name `post` (cases name read fields only), so dueDate is required on create
    for invoices and bills, drafts included.
  - Discounts: ACCPAYCREDIT with a DiscountRate was refused (400 "The document total does not equal the sum of the
    lines."); the invoices page says discounts are for ACCREC only. Bills and vendor credits do not write
    `lines.discountPercent`. A posted ACCRECCREDIT with a DiscountRate was refused the same way, with and without
    TaxAmount and unitdp, while a draft kept it (sandbox calls, BlueRival/billfold#130). Credit notes read `lines.discountPercent` and
    do not write it.
  - Not written: memo (Xero has no document memo the connector reads).
- Credit allocations, decided 2026-12-20 (BlueRival/billfold#109):
  - Written on create only: Xero refuses an allocation in the create call ("You cannot create and allocate a credit
    note in a single call") and allocates only an AUTHORISED credit. `allocations`, `allocations.documentId` and
    `allocations.amount` are create-only; `allocations.date` is read only, because Xero sets it ("the latter of the
    invoice date and the credit note date"). A change of allocations is `unsupported`.
  - Allocations on a draft (`post` false) are `rejected` at `allocations` before any call.
  - A credit that has been allocated cannot be edited: Xero answers 400 "This document cannot be edited as it has a
    payment or credit note allocated to it" (live run, 2026-12-20). The classifier reads that message as `rejected`
    with reason `record_in_use`, which the client suite accepts for an update of a record that has allocations
    (BlueRival/billfold#133).
  - Before anything is written, each document is read once (`GET Invoices/{id}`), as for payments: none of the
    kind (an invoice for a credit note, a bill for a vendor credit) is `rejected` at
    `allocations.N.documentId`; another contact at `contactId`; another currency at `currency`; more than a document
    still owes, after the earlier allocations to it, is `rejected` (`over_allocated`) at `allocations.N.amount`.
  - Then `PUT CreditNotes`, then one `PUT CreditNotes/{id}/Allocations` with `{Allocations:[{Amount, Invoice}]}`
    per allocation, in order, then a read of the credit for the answer. Allocations together over the credit's
    total are `rejected` (`over_allocated`) at `allocations`, checked once the total is known.
  - When an allocation fails or the total is exceeded, the allocations made are deleted
    (`DELETE CreditNotes/{id}/Allocations/{AllocationID}`, not `retrySafe`) and the credit is voided; the failure
    is answered. Xero refuses to void a credit that has an allocation (sandbox call: "This document cannot be edited
    as it has a payment or credit note allocated to it"), hence the order. When the undo fails, the credit stays and
    the operator log gets `credit_not_undone` with its id.
  - Sandbox, 2026-12-20: the allocation PUT answers each allocation with its `AllocationID` and a Date of year 1;
    the DELETE answers 200; the void after it answers VOIDED.
  - One PUT per allocation is sent, because a PUT with several is not all or nothing. UK demo company, 2026-12-25: a PUT with
    one valid allocation and one over what was owed answered 400, and the valid one was applied.
- Records a document write names, decided 2026-12-20 (BlueRival/billfold#117):
  - Sandbox calls, each a draft `PUT Invoices`: an unknown `AccountID` is accepted and removed from the line with
    only a warning; an unknown `TrackingOptionID` is accepted and dropped with no warning; an unknown contact or
    `TaxType` is refused (ValidationException) without naming the field. `GET TaxRates/{unknown}` answers 404.
  - So before a document create or update, the adapter reads each distinct contact, account, tax rate (by its
    code) and tracking category the input names, once each, in field order. One not there, or a tracking option its
    category does not hold, is `rejected` (`other`) at its field (`contactId`, `lines.N.accountId`,
    `lines.N.taxRateId`, `lines.N.tracking.M.optionId`) and nothing is sent. Any other failure of a read is answered
    as it is. Items were already read for their codes.
- Manual journal writes, decided 2026-12-20 (BlueRival/billfold#120):
  - From the manual: `PUT ManualJournals` creates, `POST ManualJournals/{id}` changes. `Narration` and at least two
    `JournalLines` are required; a line needs `LineAmount` (debit positive, credit negative) and an account; it may
    have `Description`, `TaxType` and at most 2 `Tracking` elements. `LineAmountTypes` defaults to `NoTax` and is not
    sent.
  - Sandbox calls: a line named by `AccountID` alone works; tracking named by category and option ids is kept. An
    unknown `AccountID` is accepted and the line kept with no account, so the accounts, tax rates and tracking a
    write names are read first, as for documents (BlueRival/billfold#117). Unbalanced lines are refused (400 ValidationException).
    `Narration` holds 3990 characters, a line `Description` 3999.
  - Tax on a line (demo company, 2026-12-23, BlueRival/billfold#226): the lines with their tax must come to 0, for a draft too. A
    `TaxAmount` that is sent is kept, also when it is not what the rate gives; without one Xero works it out. It has
    the sign of its line. Read with `LineAmountTypes` Inclusive, `LineAmount` holds the tax, and the connector takes it
    out, since a unified amount is without tax.
  - A draft and a posted journal can both be changed; the lines sent replace those there, and an element left out
    keeps its value. Status `VOIDED` works on a posted journal and `DELETED` on a draft; either the other way round
    answers 400 "The status ... cannot be applied to the document", which is passed on as `rejected`. A voided
    journal cannot be deleted.
  - A journal is in the organisation's base currency, so a create in any other currency is `rejected` (`other`) at
    `currency` and nothing is sent. `currency` cannot be changed.
  - `memo` is required (Narration). `number`, `exchangeRate` and line contacts stay unsupported.
  - Change, void and delete read the journal first; one not there or deleted is `not_found` and nothing is sent. A
    delete answers done for a journal already gone, as documents do.
- Settled with calls to the UK demo company on 2026-12-25 (issue 9):
  - `TrackingCategories?includeArchived=true` gives archived options with status `ARCHIVED`. Without it, and when the category is
    read by its id, they are absent. A deleted option is absent from both lists. Only an option that is in use can be archived:
    any other answers 400 "Tracking Option cannot be archived because it is not in use".
  - `unitdp=4` works on `CreditNotes`. Without it a unit price of 1.2345 was stored as 1.23 on a create, and read as 1.23 from a
    note that holds 1.2345. The total was right in both reads.
  - A 429 for the minute limit carries `Retry-After` in seconds (33 in one call). A 429 for calls at the same time has
    `X-Rate-Limit-Problem: concurrent` and no `Retry-After`, so core's own delay applies.
- Not settled, and why:
  - Whether the 60 days of the refresh token start again with each use. Nothing in the answer says it, so it takes a sign-in that
    is kept alive for more than 60 days. A host has to handle a sign-in that ends in either case.
  - Access to the Journals endpoint by plan. It takes a paid plan of the developer account. The connector does not read it.

## Webhooks, decided 2026-12-25 (issue 10)

- An event names every type that its record can be: an invoice event is `invoice` and `bill`, and so on. The kind that
  some events carry in `data` is not used, because `data` is optional. The cost is one more list call for the host.
- An event of an overpayment or a prepayment names `payment` and `bill_payment`. A subscription is not a record of the
  unified model, so its events name no type.
- Not settled until a real webhook is read: whether a payment also sends an event for the invoice whose balance it changes.

## Accounts and items are written, decided 2026-12-26 (issue 14)

Written from the Accounts and Items pages of the Accounting API, and calls to the UK demo company on 2026-12-26.

- Accounts:
  - `PUT Accounts` creates, with `Code` and `Name` required. `POST Accounts/{id}` changes. An id that no account has is a
    ValidationException, not 404, so a change reads the account first.
  - The status goes in a request of its own ("Cannot update account details and STATUS on the same request"). An
    archived account takes nothing but its status, so it is brought back first, and archived last.
  - Not written: `currency`, which Xero drops with no error from any account that is not a bank account; the types `bank` and
    `credit_card`, which need a bank account number that the unified account does not have; `accounts_receivable` and
    `accounts_payable`, which are system accounts; `other_expense`, which Xero does not have.
  - `OVERHEADS`, `DEPRECIATN` and `EXPENSE` are one unified type, as are some others. A type that stays is not sent, so an
    account does not move between them.
  - A tax type that does not fit the account type is refused by Xero without naming a field. One that does not exist is
    refused at `taxRateId`.
- Items:
  - `PUT Items?unitdp=4` creates. `POST Items/{id}?unitdp=4` changes, and makes a new item when no item has the id, so a
    change reads the item first. Every write needs `Code`, so a change sends the one that the item has.
  - A price with more than 4 decimal places is rounded with no error, so it is refused.
  - An unused side is sent as `IsSold` or `IsPurchased` false on a create. Values for a side that is false are dropped with no
    error, unless `true` comes with them, so a side that is given is sent with it.
  - The purchase account of a tracked item is `COGSAccountCode`. An `AccountCode` is dropped with no error.
  - Accounts are named by code, so an account without one is refused. The one read of Accounts that the answer needs
    gives the codes too.
  - Not written: `status`, which Xero items do not have; the type `inventory`, which needs an inventory account; `service`,
    which Xero does not tell from another item.
- Tax rate writes (issue 41, demo company, 2026-12-28):
  - `reportedLikeId` is the `ReportTaxType` of the rate it names. A new rate without one is refused in the UK ("The report tax
    type is required."). A company whose rates have an empty one is sent none.
  - A change sends the whole rate, which is read first: without its components Xero answers status 500.
  - A percentage is cut to 4 decimals without an error, so more are refused.
  - The percentage and the place in the return of a rate that a record uses, a draft too, cannot change: `record_in_use`. Neither
    can the percentage of the rates of the system. The name can. A rate of several components keeps its percentage.
  - Posting `Status` `DELETED` archives a rate that is used, and deletes one that is not. Both can still be read, and posting
    `ACTIVE` answers 200 and changes nothing. So both statuses are `archived`, and the status cannot be written `active`.
    Before this, a `DELETED` rate was left out, so an old document could name a rate that answered `not_found`.
  - `Status` `ARCHIVED` is refused ("Status must be either 'ACTIVE' or 'DELETED'."). A name in the call that archives is dropped,
    so the status goes in a call of its own, last.
  - The name of a deleted rate can be used again.
- Tracking writes (issue 35, demo company, 2026-12-27):
  - At most two categories are active; a third is refused ("The limit of (2) active tracking categories has been reached.").
  - Only a category or an option that a posted record uses can be archived; a draft does not count. The refusal is `record_unused`.
  - The name of an archived one cannot change, so a change restores first and renames after, and archives last. An option
    takes its name in the call that archives it, and without a name the answer has none, so its name is always sent.
  - Restoring a category also restores every option of it, also those that were archived on their own.
  - Archiving an option that is archived already answers status 500, so nothing is sent for it.
  - An option can be added to an archived category, where it is archived from the start. The connector refuses that, and
    the restoring of an option while its category is archived, with `record_inactive`.
  - The list has no version or time for them. `kind` is always `custom` and cannot change; an option has no parent.
- Quotes and purchase orders (issue 53, demo company, 2026-12-28):
  - Statuses. Quote: `DRAFT` draft, `SENT` open, `ACCEPTED`, `DECLINED`, `INVOICED`. Purchase order: `DRAFT` draft, `SUBMITTED`
    awaiting approval, `AUTHORISED` open, `BILLED` closed. `DELETED` is a deleted record. Xero has no void for either, so
    there is no `void`.
  - A new quote is a `DRAFT`, whatever status is sent. A posted one is made `SENT` by a second call. When that call is refused,
    the quote is deleted. When its outcome is not known and the host gave a key, the draft stays and the same create finishes it.
  - A change of a quote replaces all of it except the lines and the status: the title, the terms and the reference are emptied, the
    number is given anew, and the currency goes back to the home currency. So each write sends all that the quote has.
  - The status of a quote moves in steps: `SENT` from any status, `ACCEPTED` or `DECLINED` from `SENT`, `INVOICED` from `ACCEPTED`. The
    connector takes the steps between. No quote and no order goes back to `DRAFT`, so `post: false` on a posted one is refused by Xero.
  - `post: true` on a quote or an order that is past its draft changes no status.
  - The page on quotes says that an answered quote takes changes of its notes only. Changes of the lines were taken all the same.
  - A line of a quote takes and gives `AccountCode` and `ItemCode` only; an `AccountID` is dropped with no error. So a read of quotes also
    reads Accounts and Items when a line names one. A code that is gone gives a line without the id.
  - A `CurrencyRate` sent with a quote is dropped with no error, so `exchangeRate` is read only there. A purchase order keeps it.
  - A `TaxAmount` on a line is dropped with no error for both, so `lines.taxAmount` is read only.
  - Every line needs a quantity and a unit price; an order for approval also needs a description, and a quote always does.
  - `Quotes` gives no `pagination` and ignores `pageSize`: a page holds up to 100, so a full page may have another after it.
  - Both list deleted records with `status=DELETED` and If-Modified-Since.
  - `expectedDate` is `DeliveryDate`. `ExpectedArrivalDate` is not read.
- Bank transactions (issue 55, demo company, 2026-12-28):
  - `SPEND` is spent and `RECEIVE` is received. `AUTHORISED` is posted, `VOIDED` void, `DELETED` a deleted record. The
    overpayments and prepayments that the endpoint also holds are payments, so the filter `(Type=="SPEND" OR Type=="RECEIVE")`
    leaves them out, and the two sides of a transfer (`SPEND-TRANSFER`, `RECEIVE-TRANSFER`) too.
  - `Status: VOIDED` and `DRAFT` are refused, so there is no `void` and only the mode `posted`.
  - A change of a reconciled one, and its delete, answer 400 "This Bank Transaction cannot be edited as it has been reconciled
    with a Bank Statement.", which is `record_in_use`.
  - A `CurrencyCode` other than that of the bank account is dropped with no error, and a change to an account in another
    currency keeps the numbers. The connector reads the account first and refuses both. So `currency` is never changed.
  - The rate can be changed, and a change of another element keeps it.
  - The type can be changed. The contact is required, and a line without an account and an item is refused.
  - A line with a `DiscountRate` answers "The document total does not equal the sum of the lines."
  - A `Reference` of 255 characters is kept, and one of 256 is refused. A line's description of 4001 characters is kept.
  - A sign-in from before has no `accounting.banktransactions`, so the type is not in its capabilities until the user signs
    in again.
- Transfers (issue 59, demo company, 2026-12-28):
  - `BankTransfers` answers all of them at once, and ignores `page` and `pageSize`. Without `includeDeleted=true` it leaves out the deleted
    ones. If-Modified-Since finds new and deleted ones. There is a time of creation, and none of the last change or of the delete.
  - "Bank Transfers cannot be updated.", so there is no `update`. A POST of `Status: DELETED` deletes one.
  - Only bank accounts take one. It names no currency, so `Accounts` is read with it. An account without a `CurrencyCode` has the
    base currency.
  - One between two currencies cannot be created ("Multicurrency Bank Transfers ..."). The demo company has none, so reading one
    is built from the documentation: `Amount` is what leaves, and `received` is the total of the bank transaction that
    `ToBankTransactionID` names, because `CurrencyRate` is rounded.
  - A where clause with 25 ids of bank transactions is answered. One with 30 is a 404, because the address is too long. So 20 are asked
    for in a call.
  - `exchangeRate` is not read: Xero gives the rate between the two accounts, not the rate to the base currency.
  - A `Reference` of 4000 characters is kept. No longer one was tried.
  - Not settled, for a call by hand: what Xero answers to the delete of a transfer with a reconciled side. It reads as `rejected` with
    the reason `other` when the message is not the one of a bank transaction.
- Files (issue 57, from the documentation, 2026-12-28; the demo company's sign-in has no `accounting.attachments` yet):
  - The page on attachments gives the content by file name, and Xero's API specification by `AttachmentID` too. The id is used, so
    a download needs no name.
  - An upload to the name of a file that is there overwrites it. So `add` lists the files first, compares the names without
    regard to case, and answers `duplicate_name`. It also counts them, because a record takes 10.
  - An upload has an `Idempotency-Key`, like every PUT.
  - Not settled, for a call by hand: whether "10mb" is 10,000,000 or 10,485,760 bytes (the lower one is used); whether names that
    differ in case overwrite each other; whether the content by `AttachmentID` needs the `contentType` header that the
    specification names.
