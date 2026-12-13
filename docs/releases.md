# Local preview releases

## 0.13.0 · Explain the change in cash

[Cash flow](../README.md#explain-the-change-in-cash) now shows money in, money out and the change by activity. The report uses the posted cash and bank lines. A reversal contributes the opposite movement on its own date. Opening entries and transfers are shown separately. The owner can categorize a manual journal with a reason while its period is open. The entry shows the signed history. Older entries without a verified operator stay unverified.

REA reviewed the public [NetSuite cash flow guide](https://docs.oracle.com/en/cloud/saas/netsuite-quickstart/help/article_2124710478.html), evidence `ev_6e91efae9dca66a130fe309a50425652ec532468f132c10d8740843c258db781`. The guide describes period selection, beginning cash, activity groups and links to supporting detail. [ERPNext reporting documentation](https://docs.frappe.io/erpnext/accounting-reports) also describes the three groups. These observations cover published documentation only. The [IAS 7 overview](https://www.ifrs.org/issued-standards/list-of-standards/ias-7-statement-of-cash-flows.html/) describes a direct method using gross receipts and payments. freeRP independently uses that approach for a management view of USD cash and bank accounts. It makes no claim of statutory compliance or coverage of cash equivalents.

Back up both databases before updating. Schema 11 adds cash flow history. Existing manual cash journals start in review unless they are pure transfers. Journals combining a transfer with another purpose stay in review. Keep each purpose separate. A category change applies to the whole journal and its reversal. Reopening removes the company lock, so check the [recovery guide](recovery.md) before changing a closed period.

Checks used fictional companies. Upgrading restored copies preserved previous records, including a 5,000-event sample with 13,100 journal lines. Chromium covered keyboard selection, mobile width, CSV, category history, close, recovery and the [practice month](pilot.md). Local tests include paid freight, refunds, tax, cross-company isolation, unsigned input, retries and damaged category links.

## 0.12.0 · Faster lists and keyboard access

See the [capacity checks](capacity.md) for the 5,000-event exercise and repeatable steps. The owner reads the same records with fewer repeated stock calculations. Long lists have independent page controls. Search and CSV exports include matches beyond the visible page. Staff can find records within their existing permissions. Keyboard focus follows the mobile menu, inventory filters, page controls and statement selectors. Wide tables support horizontal keyboard scrolling.

Cash sales, job issues, item activity, printed purchase orders, supplier receipt timeliness and demand history use the posting date. Trace keeps the actual recording time. This can change the displayed date, supplier score or demand estimate for a backdated entry. No original posting or valuation changes. No database migration is needed from 0.11.

REA reviewed the public [Business Central list guide](https://learn.microsoft.com/en-us/dynamics365/business-central/ui-enter-criteria-filters), evidence `ev_e74d60198b456d662e84a6f1aa0c30080d6f52ab96e62937e976e8aa1e0de955`. It distinguishes broad list search from filtering individual fields. This was documentation access. freeRP uses its own selected fields, SKU matching, 100-row display and full-result export. Local Chromium checks exercised owner and staff navigation, a cashier filtering to the correct stock, separate approval, backdated entries and the restored practice month.

## 0.11.0 · Local start and recovery menu

Open **Start freeRP.cmd** on Windows or run `node launcher.mjs`. Follow the [menu guide](recovery.md#use-the-start-menu). No database migration is needed from 0.10. The server now claims its port before opening files, so a busy port stops a launch before an upgrade can begin. New practice and restored folders carry a marker that displays a banner in the browser. Copies made with earlier versions have no marker. Keep those separate and check the data folder in the startup window.

REA observed that the public [Business Central restore guide](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-backup-restore) restores to a new environment with a distinct name, evidence `ev_560b9f5aa0bcd4bf32e8aa9be613394cde8548fb5d17a089752f9714ef516521`. A separate request for an Odoo guide returned HTTP 403 and provided no workflow evidence. The local menu, copy folders, confirmation and persistent banner are freeRP design choices. A fresh REA browser saw the practice banner and owner setup instructions in the local build, evidence `ev_78bc34db847d4c6c2ccf82c938144bcbb844143a0785b0d7e5a44a3c8b6e12ab`.

All 62 automated tests passed. The menu tests cover an occupied port, cancelled restore, damaged snapshot, verification by path and independent copies. Chromium exercised keyboard sign-in, a 390-pixel layout, company creation, backup, restore and reopening with fictional data. The Windows command file displayed the menu. The operating system's handoff to the default browser, a second computer, assistive hardware and an independent operator remain unverified.

## 0.10.0 · Multi-item sales and month-end rehearsal

Try the [sales walkthrough](../README.md#combine-several-items-and-shipments) and [practice month](pilot.md). One quote can reserve several items across bins, lots and serials. Each shipment can include part of the order. Choose whole shipments for a combined invoice. A payment or refund settles against its net balance. A credit returns stock to the original location and cost source. Each line keeps its own receipt or shipment history, and each action posts in one database transaction. Older single-line records retain their entry numbers.

REA inspected the public [ERPNext stock reservation guide](https://docs.frappe.io/erpnext/stock-reservation) for reserving a quantity against a sales order item and warehouse, evidence `ev_df0d89ffe44261c99c7c40bc82aef33a7696ea9c5ceaf9241000536f9b59f2a5`. The public [Business Central shipment guide](https://learn.microsoft.com/en-us/dynamics365/business-central/sales-how-to-combine-shipments-on-a-single-invoice) describes combining posted, uninvoiced shipments for the same customer and currency, evidence `ev_055f57a8317b678f5f311699ca6f0e9da3427a5169380d9972a37578d6549703`. These were documentation checks without signed-in product access. The freeRP design uses whole base units, USD, complete quote allocation, matching names and terms, one project and department, one tax rate and one payment balance. Confirm the customer's identity before combining shipments. Duplicate customer names can be ambiguous.

Chromium exercised a two-item quote, two bins, partial shipping, picking and invoice PDFs, a 390-pixel reservation screen and line-level CSV export. A $70.95 invoice cleared after a $46.20 payment and a $24.75 return. A later $23.10 return became a refund. Seven earlier browser scenarios also passed. The automated checks cover failed allocations, serial returns, tax rounding, duplicate submissions, signed-in roles, closed dates, recovery and a second month after restore. Rehearsed upgrades from 0.1 through 0.9 on disposable databases, including an outstanding approval from 0.7.

All 61 automated checks passed. A second browser exercise closed the practice month with $1,040.10 on both sides of the balance sheet. A restored copy on the same machine rejected a January payment and settled February at $999.10 cash. The original kept its open customer balance. Use fictional data only. These checks leave live books, multi-machine deployment, local tax handling and production capacity unverified.

## 0.9.0 · Excel catalog import and named quantities

Try [importing a worksheet](../README.md#import-an-excel-catalog) and [buying and selling in different units](../README.md#buy-and-sell-in-different-units). The browser reads standard .xlsx files locally. CSV and Excel share item validation. Existing items retain their base units and reorder packs. Earlier entries keep their posted quantities. The upgrade cannot recover which size someone originally selected in an older browser.

REA inspected the [ERPNext import guide](https://docs.frappe.io/erpnext/data-import) for template and row-level feedback, evidence `ev_a36aab5a89253465c4c4c55091291d26f4b1a14ad5c27b335c0b922d71847328`. The [Business Central units guide](https://learn.microsoft.com/en-us/dynamics365/business-central/inventory-how-setup-units-of-measure) describes storing inventory in a base unit and defining alternate quantities per item, evidence `ev_069d6e01cae53190a9199e327cd0ffc299b390f6dcb81f2ac44eee1029c3f842`. Both observations used public documentation. The browsers terminated. Whole-number factors, limits and server-side conversion history are freeRP decisions. The reader uses [SpreadsheetML structure](https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document) and [cell types](https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/how-to-retrieve-the-values-of-cells-in-a-spreadsheet).

Chromium exercised synthetic workbooks with shared and inline strings, worksheet selection, leading zeros, malformed files, formula and number-format errors, hidden rows, merged cells, duplicate codes and a 390-pixel preview. A 501-item sheet was rejected before posting. A 500-item sheet produced $1,875 in opening stock with 1,000 balanced journal lines. This checks one local batch. It does not establish production capacity, compatibility with every Excel writer or synchronization with a live spreadsheet.

An imported filter started at 2 units. An order for 2 cases of 24, a receipt of 4 boxes of 6, a cash sale of 2 boxes and a job issue of 1 box left 8 in stock, worth $10. The receipt kept its 6-unit conversion after the box was changed to 7. Separate buyer, approver and receiver profiles exercised signed-in activity. 54 automated checks passed, including conflicting approval details and invalid conversion recovery. Rehearsed upgrades from 0.1 through 0.8 and approved a pending 0.7 order on a migrated copy. Seven earlier browser exercises also passed. Use fictional records only.

## 0.8.0 · Requisitions and supplier selection

[Try the supplier comparison](../README.md#ask-suppliers-for-prices). The new Parts requester role sees its own requests and catalog descriptions. Buyers work within their company and assigned department. Selected offers use the existing purchase approval rules. This release adds new tables and a status view. Existing orders and general supplier quotes remain separate from requisitions. Follow [backup and restore](recovery.md) before upgrading.

REA inspected [ERPNext's request for quotation guide](https://docs.frappe.io/erpnext/request-for-quotation). It describes carrying an internal need to multiple suppliers, printing for one recipient, and using the selected response to prepare an order. Public documentation evidence `ev_07cb081a2ffa4e01b7a9e606a5feea12cb52db90e7870fd15a313cd33e9ff703`. The temporary browser terminated. This documents a public workflow. No vendor account or live procurement data was used. One complete offer per award, a selection reason and manual printing are freeRP design choices.

Four Chromium profiles exercised a phone-width request for two bolts and three washers, two invitations, bid entry, review and a linked order. The $19.60 timely bid was selected ahead of the $19 late bid. Both PDF text checks excluded the other supplier, internal project, reason, prices and quote references. A rendered one-page PDF and the updated comparison table were inspected. The owner traced the order back to the selection and withdrew a separate request.

48 automated checks passed, including role and department limits, changed or superseded offers, duplicate submissions, withdrawal, paused purchasing and recovery failures after changing a winning price or deleting a reviewed award. Seven earlier browser exercises passed. Disposable upgrades from 0.1 through 0.7 preserved prior data. A pending 0.7 order was approved after migration. The preview is local and for fictional records only. There is no supplier portal, transmission, bid splitting or automatic purchasing.

## 0.7.0 · Teams and approvals

Back up before upgrading. [Create the owner account](../README.md#create-your-owner-account) on the trusted computer and [rehearse a staff purchase](../README.md#try-a-purchase-with-staff). Client integrations now need a session, a session header and a unique retry key. Review the [local API](../README.md#local-api-v1). Existing entries keep their dates, person tags and IDs. No prior user is assumed. The journal and its CSV distinguish a person tag from the signed-in operator. The owner can group reports by either.

REA inspected [Microsoft's purchase approval walkthrough](https://learn.microsoft.com/en-us/dynamics365/business-central/walkthrough-setting-up-and-using-a-purchase-approval-workflow). It describes separate requester and approver actions and a note. Evidence `ev_18f9d5fb04484cc45f7af7691b4a363cd32441646f31b57c68e39ef346ad0ab1`. freeRP independently uses local roles, a saved summary, a second price and availability check, a decision reason, and a separate payment approver. The test used public documentation. No vendor system was accessed with credentials.

On fictional data, four Chromium profiles exercised owner setup, staff invitations, passphrase changes, task notification and completion. A five-unit request stayed pending while purchasing was disabled. Restoring purchasing allowed approval. A receiver recorded two units at 390 pixels wide. Both journal rows named the receiver in the CSV, and the account appeared in grouped reports. Disabling that account ended access. REA separately observed the sign-in gate without any company records in a fresh browser. Evidence `ev_b04d53bc3d8ea96dc3cbe19f1348e21fb93323733aef16a338c03b9fa135f914`.

46 automated checks cover the ledger and API, including company and department boundaries, separate payment approval, stale edits and two simultaneous requests for the last unit. Only one sale posted. An exact retry returned the existing result. Seven earlier browser exercises passed behind sign-in. Disposable upgrades from 0.1 through 0.6 preserved entries, journal lines, stock, prior posting dates and locks. Restoring a populated 0.7 copy preserved four accounts, a disabled user, tasks, approvals and posted activity. A missing payment decision failed backup validation.

Use fictional data only. No network deployment, independent security assessment, bookkeeper acceptance or large-scale load test has taken place. The owner can change review settings and access all companies. The owner passphrase cannot be reset in this version. See [security guidance](../SECURITY.md) and [recovery](recovery.md).

## 0.6.0 · Finance and period close

Try [the bookkeeping walkthrough](../README.md#check-a-month-of-books). Each existing event keeps its ID and recording timestamp. Its timestamp supplies its initial UTC posting date. Legacy supplier bills default to due on their original date. Historical tax starts at zero. Review the [recovery instructions](recovery.md) before upgrading. Companies with an explicit list of modules must turn on bookkeeping to post manual entries. Statements remain readable.

REA inspected the [public Business Central bank reconciliation documentation](https://learn.microsoft.com/en-us/dynamics365/business-central/bank-how-reconcile-bank-accounts-separately). Evidence `ev_27581799e7439433ae98db8c8167c235b23c95c742c044134371ea3b06a8df80` showed a statement date cutoff and outstanding unmatched entries. freeRP uses manual selection, an explicit ending balance and an exact zero difference. No bank connection was used.

On fictional books a month with $1,000 opening cash, $20 in purchases, $7.50 paid to the supplier, $20 revenue plus $1.50 of sales tax, $8 cost of goods, $10 collected and $5 rent produced $997.50 cash, $1,021 assets, $14 liabilities, $1,007 equity and $7 income. February settlements left January unchanged. Chromium separately checked $935 cleared cash, $1,065 on both sides of the trial balance, period lock errors, a partial supplier payment and a taxable return. A fresh REA session confirmed the January 31 lock and the recorded reason. Evidence `ev_2aaf7fd1aa45f0b3b3f3ec149f101f2ae6234502e58d2b7f1a81b5dae04d7b2a`. Both temporary REA browsers terminated.

42 automated tests passed. Rehearsed upgrades from 0.1 through 0.5 using disposable copies. Compared event identities, timestamps, journal lines, stock, lot quantities, prior warehouse movements and customer balances where present. Verified fresh backups after posting additional entries. The cash forecast is a settlement scenario. Sales tax is a manually supplied rate. An independent bookkeeper, tax specialist and pilot owner have not validated these books. Continue using fictional data only.

## 0.5.0 · Sales and collections

Use [the sales example](../README.md#sell-and-collect-payment) to quote an item, reserve it, ship in parts, invoice, take payments and issue a return. Existing cash sales remain available. The new workflows use the Sales switch. Reorder suggestions now deduct reservations. Backups check reservations and customer balances against stock and the receivables journal.

REA inspected the [public Business Central sales order guide](https://learn.microsoft.com/en-us/dynamics365/business-central/sales-how-sell-products) and observed partial shipment and the shipment prerequisite for invoicing. Evidence `ev_3314a57a67edaae40a73ea3e9aef5907b161d42807a1d61d2e5bf5462a83094d`. The accounting policy, one-item quote, single-bin reservation and full invoicing of each shipment are freeRP choices. No competitor account was accessed.

In Chromium, a five-unit picking list became a shipment of three. The $15 invoice showed a $0 balance after a $12 payment, $5 credit and $2 refund. Printed PDF text matched the picking list, invoice and a separate $365 cash receipt. A first test selected a nonunique Trace button after printing. Scoping the check to the dialog passed on new data. A fresh REA session observed invoice 21 and its shipment, payment, credit and refund. Evidence `ev_b67f9c42c244193e45c8622f63142b0dbadef121286ece153dfd5873b29ad8ae`. Both REA processes terminated.

37 automated checks passed. Disposable data from 0.1 through 0.4 retained journals and stock after upgrade, accepted a reservation, shipment and invoice, and passed a new backup check. Existing cash, purchasing and warehouse browser exercises also passed. This remains a local, pre-tax preview without authentication, hardware integration or external accounting review.

## 0.4.0 · Warehouse and inventory costs

Existing items retain standard costing. Each prior stock movement receives a matching entry in Main / General. If you previously saved a module selection, enable Warehouse in Company setup to use transfers and counts. See [the walkthrough](../README.md#find-move-and-value-stock) and [recovery guide](recovery.md).

REA observed earlier cost layers and zero remaining value at depletion in [Microsoft’s public Business Central costing guide](https://learn.microsoft.com/en-us/dynamics365/business-central/design-details-costing-methods). Evidence `ev_e87c2545c0ac179df719bc6db2ac44a10ecf303c73d88800dc96910a0ed46dc8`. This establishes the documented behavior. The bin-level moving average, rounding and freight policies are independent freeRP design choices.

On synthetic records, four valves cost $8.03 including freight. Moving two split value between $4.01 and $4.02. A physical count removed a damaged valve, then a sale consumed the remaining unit at that location. After another transfer and a confirming count in a 390-pixel browser, REA searched barcode 001290 in a new session and observed one unit in each location at $2.00 and $2.01. Evidence `ev_a5a7a8d23c410b1b3249c48b7d8d740ca8e4b0f271548284d2810f599fb998a2`. Both temporary REA processes terminated. No physical scanner was tested.

The 33 automated checks cover stock, accounting, ordering, imports, recovery and local requests. Rehearsed migrations on disposable copies from 0.1, 0.2 and 0.3. Both databases retained quantities, lot balances and journal lines. Each copy accepted a transfer and passed backup verification. A second Chromium check converted two packs into twenty units and changed the demand buffer. Planning is a simple estimate. Multiple conversion factors, fractional quantities, third-party freight invoices and supplier credits after billing remain open.

## 0.3.0 · Business setup and purchasing

Import new items with validation and preview. Maintain contact records, revise reordering rules and record supplier offers. Create a multi-item purchase order, follow remaining lines, print the original document, compare delivery performance and match one supplier invoice to multiple receipts. The original order retains its supplier, price and item description after catalog edits.

The browser exercise rejected a duplicate SKU, imported three items, used an alternate supplier for one line and received two lines. The $37.10 print preview matched the three ordered amounts. The alternate price produced a $0.60 variance for six units. A separate invoice exercise posted $14.60 across two received lines. REA opened the print preview in a fresh session and observed the supplier, three quantities, prices and total. Evidence `ev_49fb11674ff7210ca35e98abb7783e25d38de5dc36422cafccf7bb3e3dd64365`. The temporary browser terminated.

Use the [recovery guide](recovery.md) when upgrading. Existing SKUs start with unit “each” and zero lead days. Legacy orders have no promised date. The data changes on first startup, so use the pre-upgrade snapshot in a fresh folder if reverting versions. Shared access, approval enforcement and live books remain outside this preview.

## 0.2.0 · Corrections and recovery

Open an entry to cancel the remaining order quantity, reverse an error or return eligible units. The original entry, explanation and accounting effects remain linked. Choose workflows by company. Use Company setup to save a local snapshot. [Backup and restore instructions](recovery.md) describe the upgrade from 0.1.

Verified with 14 automated tests and a disposable upgrade from the original archive. In Chromium, disabled and restored a workflow, saved a backup, cancelled open units, reversed a payment, bill and job issue, and recorded supplier and customer returns. The earlier purchase and sale tests also passed. A first REA run submitted the cancellation but encountered an ambiguous selector on readback. Evidence `ev_13d288e586bd0d7b35b84843fca22a0e60601652f782bffa0a39cf6fce30a2ef`. A separate fresh REA browser reopened order 1 and observed 20 cancelled, zero open, no journal posting and the linked reason. Evidence `ev_536621c6b851c285fceb56ff523b78e08894ebca5b4661c26c48fc1b1a259fac`. Both temporary processes terminated.

Corrections retain original dimensions. A person tag is not a verified operator identity. Use only fictional data on a trusted machine. The automated workflow definition is included for review. No hosted workflow or public distribution has been run.

## 0.1.0 · Original pilot

[Initial research and verification](evidence.md). One operator, local SQLite, single-item purchase orders, matching, cash sales, job material issues and journal reports.
