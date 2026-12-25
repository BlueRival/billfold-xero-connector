# Xero Accounting API: facts from official sources

Fact gathering only. Retrieved 2026-12-12. Abbreviations for sources: DEV = https://developer.xero.com ; SPEC = https://github.com/XeroAPI/Xero-OpenAPI (xero_accounting.yaml, info.version 21.0.0; xero-identity.yaml 21.0.0), read from raw.githubusercontent.com/XeroAPI/Xero-OpenAPI/master/.

## 1. Product and API identity
- Product: Xero (cloud accounting). API: "Xero Accounting API", OpenAPI info.version 21.0.0 (SPEC). Path prefix version 2.0 ("api.xro/2.0").
- Production base URL: https://api.xero.com/api.xro/2.0 (SPEC servers). Connections/identity base: https://api.xero.com (xero-identity.yaml servers). OAuth host: https://identity.xero.com (DEV/documentation/guides/oauth2/auth-flow); authorize host https://login.xero.com.
- Sandbox: no separate sandbox URL stated. Same production URL is used with a free "demo company" or a trial organisation (DEV/documentation/development-accounts). See section 2.
- Style: REST over HTTP. Formats: XML default, JSON on request. Quote: "By default all successful responses on the accounting API are returned as XML." JSON via header "Accept: application/json". Invoices, Quotes, Credit Notes also as PDF via "Accept: application/pdf" (DEV/documentation/api/accounting/requests-and-responses).
- Write verbs are unusual: PUT creates, POST updates or creates (upsert on collection), see operation list per object below (SPEC paths).
- Other Xero APIs share the same auth: Payroll AU/NZ/UK, Files, Assets, Projects, Bank Feeds, Finance, Practice Manager, eInvoicing, Account Data API (Beta) (DEV/documentation/api/accounting/overview nav).

## 2. Developer access
- Auth type: OAuth 2.0 only for new work. Quote: "The Xero API does not support basic API Key authentication." and "OAuth 1.0a is in the process of being deprecated and OAuth 2.0 is required for all new integrations." (DEV/faq/getting-started). Register an app to get client id and client secret.
- Free dev environment: "Signing up for a Xero account is free." Two options: demo company (recommended) or trial/paid org (DEV/documentation/development-accounts).
  - Demo company: unlimited invoices, auto reset 28 days after creation (app must reconnect after reset), prepopulated dummy data, cannot invite other users, resettable any time, country switchable.
  - Trial org: unlimited invoices, 30 days before billing information required, no pre-populated data, cannot reset, cannot switch country.
- Plan model (DEV/pricing, DEV/single-org-app-pricing, DEV/faq/pricing-and-policy-updates). New apps "default to a free plan".
  - Multi Organisation app plans (AUD, tax exclusive): Starter (no charge, max 5 connections, daily limit 1,000 per org, no egress allotment "n/a"), Core ($35/month, 50 connections, 10 GB egress, 5,000/day), Plus ($245/month, 1,000 connections, 50 GB, 5,000/day), Advanced ($1445/month, 10,000 connections, 250 GB, 5,000/day), Enterprise (price on application, no connection limit, volume on application). Overage egress $2.40 AUD per GB (Core, Plus, Advanced). Ingress unlimited.
  - Single Organisation app plans: Free (1 connection, 1,000 calls/day, 5 GB egress), Maker ($25 AUD/month, 5,000/day, 10 GB), Builder ($150 AUD/month, 5,000/day, 50 GB, includes Journals endpoint). Overage $2.60 AUD per GB on Maker/Builder. Billing currencies: USD, NZD, GBP, CAD, AUD, SGD, ZAR; AUD/SGD/ZAR tax inclusive, others exclusive. Maker and Builder allow Client Credentials apps; Free is "Web + PKCE". Free plan Remote MCP "Demo company only".
  - Egress excludes the Organisation endpoint ("We exclude the organisation endpoint from this usage allotment"). Egress resets 1st of month UTC, which is also the billing cycle (DEV/pricing). Egress unit: 1 GB = 2^30 bytes (FAQ).
  - Billing: credit card only. Multi-org card charged on the 1st of the month for plan plus overage. Plan upgrades take effect from the next calendar month, no pro-rata (multi-org); single-org upgrade immediate with pro-rata invoice. Multi-org downgrade by support case; "request to downgrade two times per year". Failed payment: 5 retries in 30 days; multi-org reminders day 30 and 60, plan cancelled and moved to Starter at 68 days; single-org cancelled to Free after 30 days.
  - What changes between plans (DEV/pricing table): App Certification "required" for Plus, Advanced, Enterprise (the table columns map to the last three plans). Security Assessment "required (initial and annual)" for Advanced and Enterprise. Xero App Store listing: not applicable Starter/Core, optional Plus/Advanced, required Enterprise. Rapid Sync included Advanced+ . "Journals Endpoint, XPM API, and bulk connections" included Advanced and Enterprise (requires security assessment and approval). Support: General for Starter-Plus, Priority for Advanced/Enterprise.
  - Plan change path (FAQ): "choose buy for Core, apply for Plus (your app will need to pass certification), or request Advanced features once you're on Core." "Your connections are capped at the plan maximums until you meet that plan's requirements."
- Certification / partner requirements for use by other companies' customers:
  - Uncertified apps: "Each organisation or practice is limited to connecting a maximum of five uncertified apps. There is no limit on connecting certified apps." (DEV/documentation/guides/oauth2/limits).
  - Certification checkpoints page: "Once certified you'll be upgraded to the Plus Tier." Checkpoints listed: 1 Connection (show tenant name, connection status, disconnect button using DELETE on Connections endpoint, handle disconnect from Xero side, process to delete unused connections), 2 Branding and Naming (name cannot include "Xero"), 3 App Launcher (set "Login URL for launcher"), 4 Scopes (minimal scopes; changes after certification reported to api@xero.com). Page text read only up to checkpoint 4; later checkpoints not read (DEV/documentation/xero-app-store/app-partner-guides/certification-checkpoints/).
  - Connections doc: "Once you have connected a few customers to your integration, we recommend applying to become an app partner to have your connection limit increased or to avoid contributing to the Xero organisation uncertified limit." (DEV/documentation/best-practices/managing-connections/connections/).
  - Security assessment (DEV/faq/xero-ecosystem-security-requirements-update): applies to "All multi organisation apps on the Advanced plan or higher", "All single organisation apps on the Builder plan", consumers of Accounting/Payroll/Fixed Assets/Projects/Files/Bank feeds APIs "with more than 1,000 connections", all consumers of Practice Manager and Tax APIs. Annual self assessment. Typical time "around 5 working days" for the assessment plus "5-10 working days" for review. Remediation: 30 days for plan, 60 days to implement. Single-org Builder: 30 days after purchase to pass, else downgraded to Maker and Journals scope lost, org disconnected. Standard: https://developer.xero.com/partner/security-standard-for-xero-api-consumers/ (link only, not read).
  - Xero App Store listing required only for Enterprise (FAQ). Sign Up with Xero "still recommended" but not required.
  - NOT STATED IN DOCS (pages checked: pricing, pricing FAQ, certification-checkpoints up to checkpoint 4): the effective date of the new pricing tiers; fees for certification itself; the certification review timeline. Pricing FAQ says "More information about the Xero Developer certification process can be found here" linking to certification-checkpoints.
- 2025-2026 changes seen in changelog (DEV/changelog, "Last updated: 8 December 2026"):
  - Granular scopes: apps created on or after 2 March 2026 use granular scopes; existing apps until 13 September 2027 (changelog) / "September 2027" (scopes page). See section 3.
  - "accounting.journals.read is no longer granted by default. To access journals, you'll need the Advanced tier and certification." (changelog, undated excerpt).
  - Invoices endpoint: PUT/POST mixing ACCREC and ACCPAY in one request will be rejected; target date 14 January 2027 (posted 8 December 2026).
  - POST Invoices/{InvoiceID}/Email returns 429 (no Retry-After) when the daily invoice-email limit is reached instead of 500; target 14 January 2027.
  - From 8 October 2026: "Xero will begin enforcing matching contacts when allocating credit notes, prepayments, and overpayments to invoices or bills"; mismatch returns a validation error.
  - 3 December 2026: GET Reports/ProfitAndLoss applies archived tracking options as filter and validates tracking parameters (see section 11). Organisation Class became x-extensible-enum; new plan values ULTRA, SIMPLE added; "the new US Simple plan" mentioned.
  - ExpenseClaims endpoint disabled and Receipts deprecated (31 July 2025). Practice Manager 3.0 deprecated 29 April 2026, retirement 6 May 2027.
  - Account Data API (beta) introduced, "gated behind the Advanced Developer Plan".
  - Webhooks: new per-event schema model, first for Credit Notes (changelog; see section 7).
  - 1 September 2024: high volume threshold limits on key GET endpoints (see section 5).
  - 429 limit text: calls to Remote MCP server count toward the same daily limit as API calls (limits page).

## 3. Authentication
- Flows: authorization code (web, confidential client), PKCE (native/mobile, no secret), Client Credentials (non-tenanted APIs; also tenanted for Single Organisation apps and Custom Connections), Custom Connections (DEV/documentation/guides/oauth2/overview, client-credentials). Source for all below: DEV/documentation/guides/oauth2/auth-flow unless stated.
- Authorize URL: https://login.xero.com/identity/connect/authorize?response_type=code&client_id=...&redirect_uri=...&scope=openid profile email accounting.invoices&state=123 . Redirect URI must be https; "For testing you can use http://localhost/, but not http://127.0.0.1." Auth code "may only be exchanged once and expires 5 minutes after issuance."
- Token URL: POST https://identity.xero.com/connect/token , header Authorization: Basic base64(client_id:client_secret), Content-Type application/x-www-form-urlencoded, body grant_type=authorization_code, code, redirect_uri.
- Response: access_token, id_token (only with OpenID scopes), expires_in, token_type Bearer, refresh_token (only if offline_access scope).
- Lifetimes (quote): "id_token: 5 minutes; access_token: 30 minutes; refresh_token: 60 days". Access token is a JWT containing authentication_event_id and scope array.
- Refresh: POST https://identity.xero.com/connect/token with grant_type=refresh_token and refresh_token. Quote: "The response will contain a new access token and refresh token. You must save both tokens in order to maintain api access." Grace: "you can retry using your existing refresh token for a grace period of 30 minutes. After 30 minutes your previous refresh token will expire and the user will need to re-authorise." So each refresh issues a new refresh token (rotation) and the previous one is valid for 30 more minutes.
  - NOT STATED IN DOCS (auth-flow, token-types, scopes pages): whether the 60 days is sliding from last use or fixed from issue (the text only says refresh tokens expire after 60 days and a new one is returned on refresh).
- Revoke: POST https://identity.xero.com/connect/revocation , Basic auth header, body token=<refresh token>. "A successful revocation request will return a 200 response with an empty body." Revoking "remove[s] all their connections to your app." Scopes are additive; "The only way to reduce consented scopes is to revoke the token and start again." (scopes page).
- offline_access required to get a refresh token. Webhooks page: without offline_access the connection lasts 30 minutes.
- Client credentials: POST same token URL with grant_type=client_credentials and scope in body. Non-tenanted scopes app.connections and marketplace.billing "can only be used with the Client Credentials grant type" (scopes page).
- Scopes (DEV/documentation/guides/oauth2/scopes). Identity: openid, profile, email. Accounting API scopes:
  - Broad (deprecated): accounting.transactions (+.read) covering BankTransactions, BankTransfers, BatchPayments, CreditNotes, ExpenseClaims, Invoices, LinkedTransactions, ManualJournals, Overpayments, Quotes, Payments, Prepayments, PurchaseOrders, Receipts, RepeatingInvoices; accounting.reports.read.
  - Granular (new): accounting.invoices(.read) = CreditNotes, Invoices, LinkedTransactions, Quotes, PurchaseOrders, RepeatingInvoices; accounting.payments(.read) = BatchPayments, Overpayments, Payments, Prepayments; accounting.banktransactions(.read) = BankTransactions, BankTransfers; accounting.manualjournals(.read) = ManualJournals; accounting.reports.aged.read, .balancesheet.read, .banksummary.read, .budgetsummary.read, .executivesummary.read, .profitandloss.read, .trialbalance.read, .taxreports.read; accounting.reports.tenninetynine.read.
  - Unchanged: accounting.settings(.read) = Accounts, BrandingThemes, Currencies, Items, InvoiceReminders, Organisation, TaxRates, TrackingCategories, Users; accounting.contacts(.read) = Contacts, ContactGroups; accounting.attachments(.read); accounting.budgets.read; accounting.journals.read = Journals ("general ledger").
  - Quote: "Broad scopes will remain available until September 2027." "Since March 2026, all new and existing Web and PKCE apps have been assigned granular scopes." "Custom Connections - Since 29 April 2026". Existing apps (FAQ DEV/faq/granular-scopes): granular scopes requestable from April 2026; "granular scopes won't automatically be applied to any existing tokens"; user must re-consent; mixing broad and granular allowed until migration deadline.
  - Reports and Journals need user role: "An application that has been authorised by a Standard user without the 'reports' role will not be able to access the Reports, Journals, and ManualJournals endpoints (A HTTP 403 error)." (DEV/documentation/api/accounting/reports).
  - paymentservices and bankfeeds/bankfeedsv2 scopes "only available after additional certification" (scopes page).
- Token handling for 401: "A customer may disconnect your application from within Xero at anytime so at the very least you should implement functionality to handle a 401" (DEV/documentation/api/accounting/responsecodes).

## 4. Tenancy
- Concept: tenant. Accounting API calls operate in one Organisation tenant. Other tenant types: PRACTICEMANAGER (Practice Manager account) and PRACTICE (XeroHQ practice) (DEV/documentation/guides/oauth2/tenants).
- Identifier: tenantId (uuid). Obtained after OAuth: GET https://api.xero.com/connections with Authorization: Bearer <access_token>. Optional query authEventId (filter by access token claim authentication_event_id; "Excluding this will return all available tenants"). Response is an array of {id (connection id), authEventId, tenantId, tenantType ORGANISATION|PRACTICEMANAGER|PRACTICE, tenantName, createdDateUtc, updatedDateUtc} (tenants page; SPEC xero-identity.yaml /Connections). If createdDateUtc and updatedDateUtc differ the tenant was reconnected.
- Every Accounting API request needs header xero-tenant-id: <tenantId> (required header, SPEC parameter requiredHeader; auth-flow page step 6). Also Authorization: Bearer.
- One token reaches several companies: "A user may have access to multiple tenants and will choose which ones to connect to your app." "All of the connected tenants can now be accessed with the most recent access token." One xero-tenant-id per call.
- You can only request scopes for one tenant type at a time (e.g. accounting plus practicemanager scopes in one request gives an error).
- Connection counting: connection per unique user-tenant pair; "Multiple users can connect your app to the same tenant, but only one of those connections will count towards your connection limit."
- Disconnect: DELETE https://api.xero.com/connections/{connectionId} (connection id, not tenantId) returns 204; does not invalidate tokens. Connections are also deleted if user disconnects the app, user loses permissions, token revoked, tenant deleted, app deleted. Connections persist "indefinitely even if no API calls are being made or if the access token expires."
- With client credentials and scope app.connections, GET /connections requires header xero-tenant-id and/or xero-user-id (at least one, else 400) (tenants page).
- Multi-entity/subsidiary: NOT STATED IN DOCS (no consolidation concept in Accounting API pages read). Each organisation is separate. Practice/"PRACTICE" tenant type exists for XeroHQ.
- Organisation edition values: Version AU NZ GLOBAL UK US plus ONRAMP partner/cashbook variants (AUONRAMP etc.). Cashbook/ledger orgs can be connected only by practice staff (limits page).

## 5. Rate limits and concurrency (DEV/documentation/guides/oauth2/limits unless stated)
- Per tenant: Concurrent 5 calls in progress; Minute 60 calls per minute; Daily 1,000 per day (free/Starter/Free plans) or 5,000 per day (paid plans). Calls to Remote MCP count toward same daily limit.
- Per app across all tenants: App Minute Limit 10,000 calls per minute.
- Response headers on every response: X-DayLimit-Remaining, X-MinLimit-Remaining, X-AppMinLimit-Remaining.
- Exceeded: HTTP 429. Header X-Rate-Limit-Problem says which limit. For minute or daily limit also Retry-After (seconds). "Requests are counted against a fixed window which will reset at different times for each tenant." Concurrent and app-minute limit: Retry-After stated only for minute/daily.
- Request size: max 10 MB; recommended batches up to 50 elements (3.5 MB practical per an earlier line on same page, "a ceiling of about 50 nodes per request is practical - this will ensure a request does not exceed the maximum size of 3.5MB"; page also says "maximum request size limit for all APIs is 10MB").
- Retrieval batch recommendation: filtered GET by ids "in a batch of 40" (requests-and-responses page).
- System limits (volume guidance): up to 5,000 sales invoices and 5,000 bills per month; 5,000 bank transactions per month; 4,000 tracked inventory items recommended maximum (create/update 100 items per request); contact lists above 10,000 may degrade; ~500 fixed assets.
- Early/Starter Xero plan: 20 approved AR invoices and 5 AP invoices per month; over limit gives HTTP 400 "You have reached the limit of invoices you can approve."
- High volume threshold: Journals returns max 100 per call. Changelog: threshold limits on key GET endpoints from 1 September 2024 (full list not read; the changelog excerpt says similar to the limit already on GET Payments).
- Invoice email daily limit: 429 without Retry-After (target 14 January 2027).
- Idempotency: header Idempotency-Key, "128 character max" (SPEC parameter idempotencyKey; guide https://developer.xero.com/documentation/guides/idempotent-requests/idempotency/, read 2026-12-24: a key is kept for 6 minutes from the first call; the same key with another URL, method or body gives 400; the answer is kept whatever it was, internal errors included).

## 6. Pagination, filtering, incremental sync (DEV/documentation/api/accounting/requests-and-responses unless stated)
- Paging: query page=1.. and pageSize. Quote: "The default page size is 100, with a maximum of 1000 and a minimum of 1." Out of range values are clamped. Paged endpoints named: Invoices, Contacts, CreditNotes, BankTransactions, ManualJournals, Payments, PurchaseOrders, Prepayments, Overpayments. Response includes "pagination": {page, pageSize, pageCount, itemCount}. Paged responses include line items (unpaged invoice lists are summaries).
- SPEC GET query params: Invoices: where, order, IDs, InvoiceNumbers, ContactIDs, Statuses, page, includeArchived, createdByMyApp, unitdp, summaryOnly, pageSize, searchTerm; Contacts: where, order, IDs, page, includeArchived, summaryOnly, searchTerm, pageSize; BankTransactions: where, order, page, unitdp, pageSize, References; Payments, CreditNotes, ManualJournals: where, order, page, pageSize (CreditNotes also unitdp). Checked again 2026-12-20 in https://github.com/XeroAPI/Xero-OpenAPI `xero_accounting.yaml`: unitdp is a parameter of GET /Invoices, /Invoices/{InvoiceID}, /CreditNotes and /CreditNotes/{CreditNoteID}. All accept If-Modified-Since header. Accounts GET: where, order.
- where filter: examples `Type=="BANK"`, `AmountDue > 5000 and DueDate > DateTime(2015, 01, 01)`, `Date >= DateTime(2015, 01, 01) && Date < DateTime(2015, 12, 31)`. Do not pre-encode; recommend simple == filters. Order: `?order=EmailAddress DESC`; secondary ordering by ID applied by default on several endpoints.
- Incremental sync: header If-Modified-Since (SPEC format date-time, example "2020-02-06T12:17:43.202-08:00"; docs: "UTC timestamp filter ... accurate to the second"). Quote: "Only items created or updated since the specified timestamp will be returned". Caveat quote: "Not all changes will trigger a change of the UpdatedDateUTC field. These include changes to partially paid transactions which don't generate a journal such as DueDate or SentToContact, and Contact fields pulled from other sources such as Balances, IsSupplier, and isCustomer." Docs "recommend all calls to any endpoints that have large result sets use the if-modified-since parameter."
- Journals sync: use offset (journal number), not If-Modified-Since. Quote: "To ensure complete and accurate data extraction, we recommend clients use offset instead of Modified-Since." Max 100 per response; "A partial page (fewer than 100 results) does not necessarily indicate the end of the dataset"; repeat until empty response. paymentsOnly=true gives cash-basis journals. Journals needs Advanced plan + security assessment + use case approval (DEV/documentation/api/accounting/journals).
- Deleted records: no change-data-capture endpoint or sync token stated. Deletions are status changes returned as normal records: invoices Statuses DELETED/VOIDED retrieved with `?Statuses=DELETED,VOIDED`; payments Status DELETED; bank transactions DELETED; contacts ARCHIVED (includeArchived=true); manual journals DELETED/VOIDED. Hard delete of those records is not offered. Webhook UPDATE event covers archive and delete states for contacts/invoices.
- Documents, by calls against a demo company on 2026-12-20: `where=Type=="ACCREC"` filters Invoices and `where=Type=="ACCPAYCREDIT"` filters CreditNotes. CreditNotes answers 200 to `unitdp=4` and also to `unitdp=banana`, so acceptance proves nothing; its amounts there have two places. List lines give `Tracking` with `TrackingCategoryID`, `Name` and `Option` but no `TrackingOptionID`; a read by id gives the option id. Credit allocations carry AllocationID, Amount, Date and Invoice. Statuses seen in a default invoice list: PAID, AUTHORISED, DRAFT (no DELETED or VOIDED document existed to test). Option names are unique within a category, ignoring case.
- Deleted documents and journals, by calls against a demo company on 2026-12-20: a draft ACCREC invoice, a draft ACCPAYCREDIT credit note and a draft manual journal were each deleted by POST `{"<Collection>":[{"Status":"DELETED"}]}` to `<Collection>/{id}`. Each then had Status DELETED and an UpdatedDateUTC at the time of the delete. A plain list (`?page=1`, no Statuses) includes DELETED records. `where=Type=="ACCREC" AND Status=="DELETED"` (Invoices), `where=Type=="ACCPAYCREDIT" AND Status=="DELETED"` (CreditNotes) and `where=Status=="DELETED"` (ManualJournals) answered only the deleted record, with and without If-Modified-Since. A read by id of a deleted record answers 200.
- Rapid Sync: listed as included from Advanced plan (pricing page); NOT STATED IN DOCS what it is (page checked: pricing).

## 7. Webhooks / events (DEV/documentation/guides/webhooks/overview)
- Per-app subscription; events for every connected organisation. Configured in developer portal (category + HTTPS URL). 
- Categories and types: Contact CREATE/UPDATE (UPDATE includes archive), Credit Note CREATE/UPDATE, Invoice CREATE/UPDATE (includes archive), Overpayment CREATE/UPDATE, Payment CREATE/UPDATE (page text: "An existing payment has been deleted (removed)"), Prepayment CREATE/UPDATE, Subscription CREATE/UPDATE. No Bank transaction, Manual journal, Account, Item webhooks listed.
- Payload: thin. JSON {events:[...], lastEventSequence, firstEventSequence, entropy} plus optional data object for some categories. Event element fields, from https://raw.githubusercontent.com/XeroAPI/Xero-OpenAPI/master/xero-webhooks.yaml (version 21.0.0, read 2026-12-25): resourceUrl, resourceId, tenantId, tenantType (ORGANISATION, APPLICATION), eventCategory (CONTACT, INVOICE, SUBSCRIPTION, CREDITNOTE, PREPAYMENT, OVERPAYMENT, PAYMENT), eventType (CREATE, UPDATE), eventDateUtc, and an optional data. data.Type of a credit note is ACCPAYCREDIT or ACCRECCREDIT; data.PaymentType of a payment names the kind of document it was applied to; for an invoice no data is described, so whether it is a bill is NOT STATED. Records must be fetched by id from the API.
- Signature: header x-xero-signature = base64 of HMAC-SHA256 of the raw payload with the webhook signing key (portal "Webhook Key"). Quote: "If the payload is hashed using HMACSHA256 with your webhook signing key and base64 encoded, it should match the signature in the header."
- Endpoint rules: HTTPS port 443, respond 2xx within 5 seconds, no cookies in response, return 401 for invalid signature.
- Intent to receive validation: sequence of POSTs with empty events; 2xx for correctly signed, 401 for incorrectly signed; may take up to 30 seconds. Until passed no events delivered.
- Retries: immediate retry, then spaced 15 minutes; after 24 hours without success subscription is disabled and collaborators emailed; events during Retry/Disabled saved up to 31 days and replayed in order after recovery. Consumers must "implement idempotency logic and support message replayability."

## 8. Errors (DEV/documentation/api/accounting/responsecodes)
- Codes: 200 OK; 400 validation exception; 401 invalid authorization credentials; 403 no permission; 404; 412 precondition failed (also returned for TLS 1.0); 429 rate limit; 500; 501 not implemented (e.g. POST Organisation); 503 not available (maintenance) and 503 "The Organisation is offline" (retry about 5 minutes).
- 400 body (JSON): {"ErrorNumber":10,"Type":"ValidationException","Message":"A validation exception occurred","Elements":[{"ValidationErrors":[{"Message":"..."}]}]}. Entities also carry ValidationErrors and Warnings arrays (SPEC).
- summarizeErrors=false query param (SPEC description: "If false return 200 OK and mix of successfully created objects and any with validation errors") for batch writes; response is always 200 with per-element errors.
- Payroll not provisioned example error and plan-limit 400 noted above.
- Auth errors from identity server: NOT STATED IN DOCS on pages read (troubleshooting page https://developer.xero.com/documentation/guides/oauth2/troubleshooting not read).

## 9. Data conventions
- Money: JSON number (SPEC: type number, format double). Unit amounts default 2 decimals; query param unitdp=4 opts in to four decimal places (SPEC parameter unitdp). CurrencyRate max length 18.6 (SPEC invoice description).
- Currency: ISO 4217 3-letter code, enumerated CurrencyCode (SPEC). Multi-currency invoices accept CurrencyCode and CurrencyRate; "If no rate is specified, the XE.com day rate is used." Org BaseCurrency on Organisation. Multi-currency enablement in Xero is an org setting (not stated in pages read).
- Dates: input "YYYY-MM-DD" (SPEC Invoice.Date description). Date defaults "to the current date based on the timezone setting of the organisation". Datetime fields: UpdatedDateUTC. JSON output uses Microsoft date format, quote: `"DateTimeUTC": "\/Date(1439434356790)\/"` and `"PeriodLockDate": "\/Date(1419937200000+0000)\/"`; value is unix milliseconds. Some elements also have String variants (DateString, DueDateString, UpdatedDateUTCString). Connections endpoint uses ISO strings like "2019-07-09T23:40:30.1833130". Report DateTimeUTC example in 1099 doc shows "/Date(1768435200)/" (seconds), inconsistent with milliseconds statement.
- IDs: UUID strings (JournalNumber and ContactNumber are other keys; Journals use integer JournalNumber).
- Line amounts: LineAmountTypes enum Exclusive, Inclusive, NoTax (default exclusive).
- Optimistic concurrency: NOT STATED IN DOCS (no SyncToken/ETag in SPEC schemas read; UpdatedDateUTC is returned but no If-Match found). Pages checked: requests-and-responses, SPEC schemas for Invoice, Contact, Account. Idempotency-Key header is available for safe retries.
- Upsert: POST on collection (e.g. POST /Invoices) updates or creates; PUT creates only (SPEC operationIds createX vs updateOrCreateX).
- Batch: many objects per request; max request 10 MB.

## 10. Objects
Common: all paths prefixed https://api.xero.com/api.xro/2.0 , all need xero-tenant-id. Status lists from DEV/documentation/api/accounting/types and SPEC enums.

### a. Organisation (Organisation, scope accounting.settings.read)
- GET /Organisation (getOrganisations) returns Organisations array; GET /Organisation/Actions; POST Organisation returns 501. Key fields (SPEC Organisation): OrganisationID uuid, APIKey, Name, LegalName, PaysTax, Version (AU NZ GLOBAL UK US + ONRAMP variants), OrganisationType, BaseCurrency, CountryCode, IsDemoCompany, OrganisationStatus, RegistrationNumber, TaxNumber, FinancialYearEndDay (int), FinancialYearEndMonth (int), SalesTaxBasis (PAYMENTS INVOICE NONE CASH ACCRUAL FLATRATECASH FLATRATEACCRUAL ACCRUALS), SalesTaxPeriod (MONTHLY QUARTERLY1 QUARTERLY2 QUARTERLY3 ANNUALLY ONEMONTHS TWOMONTHS SIXMONTHS 1MONTHLY 2MONTHLY 3MONTHLY 6MONTHLY QUARTERLY YEARLY NONE), DefaultSalesTax, DefaultPurchasesTax, PeriodLockDate, EndOfYearLockDate, CreatedDateUTC, Timezone, ShortCode, Class (string; see Types page values DEMO TRIAL STARTER STANDARD PREMIUM ... plus ULTRA SIMPLE added 2026; extensible enum), Edition (BUSINESS PARTNER), LineOfBusiness, Addresses, Phones, ExternalLinks, PaymentTerms.
- Organisation.Timezone: an enum of 141 Windows time zone ids in capitals with spaces, periods and hyphens removed, such as NEWZEALANDSTANDARDTIME and PACIFICSTANDARDTIME(MEXICO) (SPEC TimeZone, https://github.com/XeroAPI/Xero-OpenAPI/blob/154bf85f474d233d4d65d224690774e5e2504b95/xero_accounting.yaml). 139 of them match a Windows id in the CLDR table windowsZones.xml, which gives each the IANA name of its territory 001 (https://github.com/unicode-org/cldr/blob/c4bb2c199c5385088f52011c4d4c813f2c36db1e/common/supplemental/windowsZones.xml). KAMCHATKASTANDARDTIME and MIDATLANTICSTANDARDTIME are not in CLDR.
- Fiscal year start: expressed as FinancialYearEndDay and FinancialYearEndMonth (year end, not start).

### b. Chart of accounts (Accounts, scope accounting.settings)
- GET /Accounts (where, order; If-Modified-Since), PUT /Accounts create, GET/POST /Accounts/{AccountID} (update), DELETE /Accounts/{AccountID} ("Deletes a chart of accounts"). Attachments sub-resource.
- Fields: AccountID uuid, Code, Name (max 150), Type, BankAccountNumber, Status (ACTIVE ARCHIVED DELETED), Description, BankAccountType (BANK CREDITCARD PAYPAL NONE ""), CurrencyCode, TaxType, EnablePaymentsToAccount, ShowInExpenseClaims, Class (read-only: ASSET EQUITY EXPENSE LIABILITY REVENUE), SystemAccount (read-only: DEBTORS CREDITORS BANKCURRENCYGAIN GST GSTONIMPORTS HISTORICAL REALISEDCURRENCYGAIN RETAINEDEARNINGS ROUNDING TRACKINGTRANSFERS UNPAIDEXPCLM UNREALISEDCURRENCYGAIN WAGEPAYABLES CIS*), ReportingCode, ReportingCodeName, HasAttachments, UpdatedDateUTC, AddToWatchlist.
- Account Type full list (Types page): BANK, CURRENT, CURRLIAB, DEPRECIATN, DIRECTCOSTS, EQUITY, EXPENSE, FIXED, INVENTORY, LIABILITY, NONCURRENT, OTHERINCOME, OVERHEADS, PREPAYMENT, REVENUE, SALES, TERMLIAB.
- Parent/sub accounts: no parent field in Account schema. NOT STATED IN DOCS as a hierarchy (SPEC Account schema checked). Active flag = Status.

### c. Customers and vendors (Contacts, scope accounting.contacts)
- One object "Contact" for both. IsCustomer and IsSupplier are read-only flags (set when transactions exist). GET /Contacts, PUT create, POST upsert; GET /Contacts/{ContactID}; POST /Contacts/{ContactID}; GET /Contacts/{ContactNumber}. No DELETE: archive by setting ContactStatus ARCHIVED. ContactGroups at /ContactGroups. Attachments.
- Fields: ContactID, MergedToContactID, ContactNumber (max 50), AccountNumber (max 50), ContactStatus (ACTIVE ARCHIVED GDPRREQUEST), Name (max 255, required), FirstName, LastName, CompanyNumber, EmailAddress, ContactPersons, BankAccountDetails, TaxNumber (max 50), TaxNumberType (SSN EIN ITIN ATIN), AccountsReceivableTaxType, AccountsPayableTaxType, Addresses (types POBOX, STREET, DELIVERY), Phones (DEFAULT DDI MOBILE FAX), SalesDefaultLineAmountType / PurchasesDefaultLineAmountType (INCLUSIVE EXCLUSIVE NONE), DefaultCurrency, SalesDefaultAccountCode, PurchasesDefaultAccountCode, SalesTrackingCategories, PurchasesTrackingCategories, PaymentTerms, Balances (AccountsReceivable/AccountsPayable outstanding and overdue), ContactGroups, UpdatedDateUTC, HasAttachments.
- summaryOnly=true returns lightweight response.

### d. Items (Items, scope accounting.settings)
- GET /Items, PUT, POST (upsert), GET/POST/DELETE /Items/{ItemID}. Fields: ItemID, Code (max 30, required), Name (max 50), Description (max 4000), PurchaseDescription, IsSold, IsPurchased, PurchaseDetails and SalesDetails {UnitPrice, AccountCode, COGSAccountCode, TaxType}, IsTrackedAsInventory, InventoryAssetAccountCode, TotalCostPool, QuantityOnHand, UpdatedDateUTC. No Status field in schema.

### e. Tax rates (TaxRates, scope accounting.settings)
- GET /TaxRates (also /TaxRates/{TaxType}), PUT create, POST update. No delete verb; Status ACTIVE DELETED ARCHIVED PENDING. Fields: Name, TaxType (string code), TaxComponents [{Name, Rate (double), IsCompound, IsNonRecoverable}], ReportTaxType (e.g. INPUT OUTPUT EXEMPTOUTPUT BASEXCLUDED ... region specific), CanApplyToAssets/Equity/Expenses/Liabilities/Revenue, DisplayTaxRate, EffectiveRate (read-only). Line items reference TaxType code. Taxability, SalesTaxCodeId, TaxBreakdown exist on LineItem (US).

### f. Sales invoices (Invoices, scope accounting.invoices)
- Same object for sales and bills, discriminated by Type (ACCREC sales, ACCPAY bill; spec also lists ACCPAYCREDIT etc. for shared schema). GET /Invoices, PUT create, POST upsert, GET/POST /Invoices/{InvoiceID}, GET .../pdf, .../OnlineInvoice, POST .../Email, Attachments, History. Delete/void by POST status DELETED (drafts/submitted) or VOIDED (authorised).
- Fields: InvoiceID, InvoiceNumber (max 255), Reference (ACCREC only), Type, Contact, Date, DueDate, ExpectedPaymentDate, PlannedPaymentDate, Status (DRAFT SUBMITTED DELETED AUTHORISED PAID VOIDED), LineAmountTypes, LineItems, CurrencyCode, CurrencyRate, SubTotal, TotalTax, Total, TotalDiscount, AmountDue, AmountPaid, AmountCredited, FullyPaidOnDate, SentToContact, BrandingThemeID, Url, RepeatingInvoiceID, HasAttachments, UpdatedDateUTC, Payments, Prepayments, Overpayments, CreditNotes (read-only links), InvoiceAddresses, Warnings, ValidationErrors.
- LineItem: LineItemID, Description, Quantity, UnitAmount, ItemCode, AccountCode, AccountID, TaxType, TaxAmount, LineAmount, DiscountRate, DiscountAmount, Tracking [{TrackingCategoryID, TrackingOptionID, Name, Option}].
- Note: allowBackorders header/param for tracked inventory. Mixed ACCREC and ACCPAY in one request will be rejected from 14 January 2027.

### g. Credit notes (CreditNotes, scope accounting.invoices)
- GET/PUT/POST /CreditNotes, GET/POST /CreditNotes/{CreditNoteID}, pdf, Allocations (PUT /CreditNotes/{id}/Allocations, DELETE /Allocations/{AllocationID}), Attachments, History. Types ACCRECCREDIT, ACCPAYCREDIT (so vendor credits share the object). Status same as invoices. Fields: CreditNoteID, CreditNoteNumber, Contact, Date, DueDate, LineItems, SubTotal, TotalTax, Total, CurrencyCode, CurrencyRate, RemainingCredit, AppliedAmount, Allocations [{AllocationID, Invoice, Amount, Date, IsDeleted}], Payments, FullyPaidOnDate, SentToContact, Reference, BrandingThemeID.
- Allocation requires same contact on both sides from 8 October 2026 (changelog).

### h. Bills and vendor credits
- Bills: Invoices endpoint with Type ACCPAY (same schema as f). Vendor credits: CreditNotes with Type ACCPAYCREDIT. Also PurchaseOrders endpoint (Statuses DRAFT SUBMITTED AUTHORISED BILLED DELETED), RepeatingInvoices, Quotes (DRAFT DELETED SENT DECLINED ACCEPTED INVOICED); not read in detail.

### i. Payments (Payments, scope accounting.payments)
- GET /Payments, PUT create, POST create (batch), GET /Payments/{PaymentID}, POST /Payments/{PaymentID} used to delete (set Status DELETED). Fields: PaymentID, Invoice {InvoiceID or InvoiceNumber}, CreditNote, Prepayment, Overpayment, Account {AccountID or Code}, Date, CurrencyRate, Amount, BankAmount, Reference, IsReconciled, Status (AUTHORISED DELETED), PaymentType (read-only: ACCRECPAYMENT ACCPAYPAYMENT ARCREDITPAYMENT APCREDITPAYMENT AROVERPAYMENTPAYMENT ARPREPAYMENTPAYMENT APPREPAYMENTPAYMENT APOVERPAYMENTPAYMENT), BatchPaymentID, UpdatedDateUTC. One payment object serves received (ACCREC invoice) and made (ACCPAY bill); link via Invoice reference, direction by invoice type. Also /BatchPayments, /Overpayments, /Prepayments (types RECEIVE-/SPEND- ; status AUTHORISED PAID VOIDED), allocations via PUT .../Allocations.

- Payments page re-read 2026-12-20 (DEV/documentation/api/accounting/payments): "Amount: The amount of the payment in the currency of the Invoice the payment was made against"; "BankAmount: The amount of the payment in the currency of the Account"; optimised where filters include `PaymentType` (equals) and `Status` (equals); "100 ... will be returned per call as the default when the page parameter is used". Demo company GET /Payments?page=1: 84 payments, only ACCRECPAYMENT and ACCPAYPAYMENT, 64 AUTHORISED and 20 DELETED (a plain list includes deleted ones); each nested Invoice carries InvoiceID, Type, CurrencyCode and Contact.ContactID, in a list and in a read by id; where=PaymentType=="ACCRECPAYMENT" answered only that type.

### j. Manual journals (ManualJournals, scope accounting.manualjournals)
- GET/PUT/POST /ManualJournals, GET/POST /ManualJournals/{ManualJournalID}, Attachments, History. Fields: ManualJournalID, Narration, Date, LineAmountTypes, Status (DRAFT POSTED DELETED VOIDED ARCHIVED in the OpenAPI enum; the types page lists DRAFT, POSTED, "DELETED: A Deleted Draft ManualJournal" and "VOIDED: A Voided Posted ManualJournal"), Url, ShowOnCashBasisReports, JournalLines [{LineAmount (positive debit, negative credit: "Debits are positive, credits are negative value", manualjournals page, read 2026-12-20), AccountCode, AccountID, Description, TaxType, Tracking, TaxAmount, IsBlank}], UpdatedDateUTC, HasAttachments. Read-only ledger view is the separate Journals endpoint (section 6) with JournalID, JournalDate, JournalNumber, CreatedDateUTC, Reference, SourceID, SourceType (ACCREC ACCPAY ... MANJOURNAL PAYSLIP etc.), JournalLines [{JournalLineID, AccountID, AccountCode, AccountType, AccountName, Description, NetAmount (positive debit, negative credit), GrossAmount, TaxAmount, TaxType, TaxName, TrackingCategories}].
- Manual journals, by calls against a demo company on 2026-12-20: `ManualJournals?page=1` answered 2 journals (POSTED and DRAFT) with `pagination` and every line. Journal keys: CreditTotal, Date, DebitTotal, HasAttachments, JournalLines, LineAmountTypes, ManualJournalID, Narration, ShowOnCashBasisReports, Status, UpdatedDateUTC. Line keys: AccountCode, AccountID, Description, IsBlank, LineAmount, TaxAmount, TaxType, Tracking. No currency field; the organisation's BaseCurrency was USD. The lines of each journal sum to 0 with debits positive. No line had tracking. `Journals` answered 401 `AuthorizationUnsuccessful` to the same connection.

### k. Bank accounts and transactions
- Bank accounts are Accounts with Type BANK (BankAccountType BANK, CREDITCARD, PAYPAL). GET /Accounts?where=Type=="BANK".
- BankTransactions (scope accounting.banktransactions): GET/PUT/POST /BankTransactions, GET/POST /BankTransactions/{id}, Attachments, History. Type RECEIVE RECEIVE-OVERPAYMENT RECEIVE-PREPAYMENT SPEND SPEND-OVERPAYMENT SPEND-PREPAYMENT (RECEIVE-TRANSFER, SPEND-TRANSFER GET only). Status AUTHORISED DELETED VOIDED. Fields: BankTransactionID, Contact, LineItems, BankAccount, IsReconciled, Date, Reference, CurrencyCode, CurrencyRate, Url, LineAmountTypes, SubTotal, TotalTax, Total, PrepaymentID, OverpaymentID, UpdatedDateUTC.
- BankTransfers: /BankTransfers (FromBankAccount, ToBankAccount, Amount, Date, CurrencyRate, FromIsReconciled, ToIsReconciled, Status AUTHORISED DELETED).
- Bank statements/feeds: separate Bank Feeds API (certification-gated scope) and Finance API; not covered here. BankSummary report exists (section 11).

### l. Currencies and exchange rates
- GET /Currencies (where) lists org currencies {Code, Description}; PUT /Currencies adds a currency. No exchange-rate endpoint or rate table in the Accounting API paths (SPEC path list checked). Rates are per-document CurrencyRate; default is XE.com day rate. Currency add and multi-currency being enabled: NOT STATED IN DOCS pages read.

### m. Tracking (TrackingCategories, scope accounting.settings)
- GET/PUT /TrackingCategories, GET/POST/DELETE /TrackingCategories/{id}, PUT /TrackingCategories/{id}/Options, POST/DELETE .../Options/{TrackingOptionID}. Fields: TrackingCategoryID, Name (max 100), Status (ACTIVE ARCHIVED DELETED), Options [{TrackingOptionID, Name (max 100), Status}]. GET param includeArchived=true. Documents reference via LineItem.Tracking. 100 char limit on options enforced with 400. Projects are a separate Projects API.

### n. Attachments
- Per object: GET /{Object}/{id}/Attachments (list), GET .../Attachments/{AttachmentID} or /{FileName}, PUT/POST .../Attachments/{FileName} (raw body bytes, content type header). Objects with attachments: Accounts, BankTransactions, BankTransfers, Contacts, CreditNotes, Invoices, ManualJournals, PurchaseOrders, Quotes, Receipts, RepeatingInvoices (and LinkedTransactions per scope list). Scope accounting.attachments. Fields: AttachmentID, FileName, Url, MimeType, ContentLength, IncludeOnline (invoice online visibility; param IncludeOnline). Max file size: NOT READ (attachments doc page https://developer.xero.com/documentation/api/accounting/attachments not fetched).

## 11. Reports (GET /Reports/{Name}; JSON or XML; Reports scope accounting.reports.* ; DEV/documentation/api/accounting/reports and SPEC)
- Layout: "a collection of rows and cells. Rows can be of various types (e.g. header, section, row and summary row elements). Cells can contain values and attributes with nested values." Response wrapper: {Reports:[{ReportID, ReportName, ReportType, ReportTitles, ReportDate, UpdatedDateUTC, Rows:[{RowType Header|Section|Row|SummaryRow, Cells:[{Value, Attributes}], Rows}]}]} (shape from docs text; exact field names not captured from the example in pages read).
- Endpoints listed: AgedPayablesByContact, AgedReceivablesByContact, BalanceSheet, BankSummary, BudgetSummary, ExecutiveSummary, ProfitAndLoss, TrialBalance, TenNinetyNine (US), BAS and GST reports (AU, NZ); GET /Reports (list published) and /Reports/{ReportID}.
- ProfitAndLoss params (SPEC): fromDate, toDate, periods (1 to 12), timeframe (MONTH QUARTER YEAR), trackingCategoryID, trackingCategoryID2, trackingOptionID, trackingOptionID2, standardLayout, paymentsOnly (cash basis; default accrual). 3 December 2026 change: archived tracking option now filters; validation error if trackingCategoryID is not active, trackingOptionID not in that category, or option sent without category.
- BalanceSheet params: date, periods, timeframe (MONTH QUARTER YEAR), trackingOptionID1, trackingOptionID2, standardLayout, paymentsOnly.
- TrialBalance params: date (e.g. 2018-03-31), paymentsOnly.
- AgedReceivablesByContact / AgedPayablesByContact params: contactId (required), date, fromDate, toDate (docs example uses fromDate and toDate).
- BankSummary params: fromDate, toDate. BudgetSummary: date, periods, timeframe (1 month, 3 quarter, 12 year). ExecutiveSummary: date.
- General ledger / transaction detail: no report endpoint; use Journals endpoint (premium, section 6). Cash flow statement: NOT STATED IN DOCS (no Reports path in SPEC; checked report list).
- 1099 report: GET /Reports/TenNinetyNine?reportYear=2025, US only, needs advisor role.
- Demo company calls, 2026-12-20:
  - TrialBalance: header cells Account, Debit, Credit, YTD Debit, YTD Credit; sections Revenue, Expenses, Assets, Liabilities, Equity, then a section with the SummaryRow Total. Each account Row has 5 cells; each cell has Attributes [{Value: AccountID, Id: "account"}]; values are "" or decimal text. YTD columns are the balance on the day; income and expense YTD resets at the fiscal year start, and Retained Earnings holds the earlier years' net income.
  - ProfitAndLoss without periods: header ["", "<date>"]; account Rows have 2 cells, both with the account attribute; SummaryRows and rows of untitled sections have no attributes. Revenue is positive for a credit, expenses for a debit.
  - ProfitAndLoss refuses fromDate and toDate more than 365 days apart: 400 ValidationException, ErrorNumber 10, "The fromDate and toDate parameters must be with 365 days of each other." (NOT STATED IN DOCS). A fromDate of 1900-01-02 through 1970-01-01 is accepted with any toDate and gives all-time totals; 1980 and later are refused; 1900-01-01 gives all zeros.
  - paymentsOnly=true changes the values of both reports (cash basis).
  - Accounts lists archived accounts (Status ARCHIVED). where=SystemAccount=="RETAINEDEARNINGS" answers the one Retained Earnings account.
  - BalanceSheet?date=2026-12-20 answered for 31 Dec 2026, with a second column for 31 Dec 2025, as the page says (end of the month of the date; the same month of the previous year). Account Rows carry the account attribute; Current Year Earnings carries the account attribute with an AccountID that is not in the chart, plus fromDate and toDate attributes; Retained Earnings carries the real account. Liabilities and equity are positive for a credit.
  - At 2026-12-31 the TrialBalance asset, liability and equity rows (YTD Debit less YTD Credit) were the BalanceSheet rows with liabilities and equity negated, and the negated sum of the revenue and expense rows was the Current Year Earnings row.

## 12. Known gaps and quirks
- Dates in JSON are Microsoft "/Date(ms)/" strings; XML default; unitdp=4 opt-in.
- Not all changes bump UpdatedDateUTC (so If-Modified-Since can miss DueDate, SentToContact, partial payment changes, Contact Balances/IsSupplier/IsCustomer).
- If-Modified-Since on Journals "may cause missing journals"; use offset.
- Journals endpoint is premium: Advanced plan (multi-org) or Builder (single-org), security assessment and use-case approval; accounting.journals.read not granted by default.
- ExpenseClaims endpoint disabled and Receipts deprecated (Classic Expenses retired).
- POST /Organisation returns 501; Contacts and TaxRates have no DELETE; Payments deleted via POST with Status DELETED.
- Delivery address type is read-only and not valid for contacts.
- summarizeErrors=false returns 200 with partial success.
- 5 concurrent calls per tenant; app minute limit 10,000; 5 uncertified apps per organisation.
- Demo company resets every 28 days (connection lost).
- Starter Xero plan caps approved invoices (20 AR, 5 AP per month).
- Cashbook/ledger partner editions can connect only via practice staff and invoicing is not available there.
- Region differences: ReportTaxType values and GST/BAS/1099 reports differ per country; US sales tax fields on LineItem (Taxability, SalesTaxCodeId, TaxBreakdown).
- Idempotency-Key supported (128 chars max).
- Mixed ACCREC/ACCPAY invoice requests will be rejected from 14 January 2027.
- Data egress is billed: "Retrieving all invoices does not return line item details" unless paged (limits page).

## 13. Official SDKs (GitHub API data, retrieved 2026-12-12)
- xero-node (TypeScript/JavaScript, MIT, not archived): https://github.com/XeroAPI/xero-node ; latest release 21.0.0 published 2026-12-03; last push 2026-12-03.
- Also maintained under github.com/XeroAPI: xero-python (Python), xero-ruby, xero-php-oauth2, Xero-Java, Xero-NetStandard (C#), all last pushed 2026-12-03. Xero-OpenAPI (MIT, pushed 2026-12-03), xero-mcp-server (TypeScript, pushed 2026-11-10), xero-agent-toolkit, xero-prompt-library, xero-command-line. Archived: Xero-Net, Xero-CFML.
- OpenAPI spec files are the SDK generation source (FAQ: "use our OpenAPI spec to generate your own SDK").
- SDK release notes linked from DEV/changelog for .NET, Java, Node, Ruby, Python, PHP.
- Remote MCP server (Xero) listed at https://developer.xero.com/documentation/guides/remote-mcp/overview/ (not read).

## 14. Sources read
- https://developer.xero.com/documentation/guides/oauth2/limits
- https://developer.xero.com/documentation/guides/oauth2/auth-flow
- https://developer.xero.com/documentation/guides/oauth2/scopes
- https://developer.xero.com/documentation/guides/oauth2/tenants
- https://developer.xero.com/documentation/guides/oauth2/token-types
- https://developer.xero.com/documentation/guides/oauth2/client-credentials
- https://developer.xero.com/documentation/guides/oauth2/overview (link list only)
- https://developer.xero.com/pricing
- https://developer.xero.com/single-org-app-pricing
- https://developer.xero.com/faq/pricing-and-policy-updates
- https://developer.xero.com/faq/getting-started
- https://developer.xero.com/faq/granular-scopes
- https://developer.xero.com/faq/xero-ecosystem-security-requirements-update
- https://developer.xero.com/changelog
- https://developer.xero.com/documentation/development-accounts
- https://developer.xero.com/documentation/xero-app-store/app-partner-guides/certification-checkpoints/
- https://developer.xero.com/documentation/best-practices/managing-connections/connections/
- https://developer.xero.com/documentation/api/accounting/overview
- https://developer.xero.com/documentation/api/accounting/requests-and-responses
- https://developer.xero.com/documentation/api/accounting/responsecodes
- https://developer.xero.com/documentation/api/accounting/types
- https://developer.xero.com/documentation/api/accounting/reports
- https://developer.xero.com/documentation/api/accounting/journals
- https://developer.xero.com/documentation/guides/webhooks/overview
- https://raw.githubusercontent.com/XeroAPI/Xero-OpenAPI/master/xero_accounting.yaml
- https://raw.githubusercontent.com/XeroAPI/Xero-OpenAPI/master/xero-identity.yaml
- https://api.github.com/repos/XeroAPI/xero-node (and /releases/latest), https://api.github.com/repos/XeroAPI/Xero-OpenAPI, https://api.github.com/orgs/XeroAPI/repos
- Not available: https://developer.xero.com/documentation/api/accounting/release-notes and .../xero-app-store/app-partner-guides/overview/ returned "Not Authorized."
