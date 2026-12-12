# Local preview releases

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
