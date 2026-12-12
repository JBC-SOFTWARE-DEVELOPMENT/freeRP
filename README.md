# freeRP

A local, open-source ERP for small parts distributors and service shops. Follow a part from a purchase order through receiving, a matched supplier bill, a cash sale or a job. Open any item’s activity to see the stock change and its debit and credit together.

**0.6.0 · Single-operator preview · [MIT license](LICENSE)**

All features are free, with no seat fees or license limits. Shared accounts and permissions are still in development. The [project rules](AGENTS.md) apply to every module. See [the roadmap](docs/roadmap.md), [release checks](CONTRIBUTING.md) and [security guidance](SECURITY.md).

## Run it

Use Node.js 24.2 or newer. Tested on Windows with Node 26.13.1. There are no npm packages to install or external services to configure.

```sh
node server.mjs
```

Open [freeRP on this computer](http://127.0.0.1:4317/). Stop the server with Ctrl+C. Run `node --test` to check the ledger and API. The optional `PORT` and `FREERP_HOME` environment variables change the port and database folder.

## Try one transaction

On first use, Atlas Supply has twelve fictional items. The sample keeps your changes.

1. Open **Inventory → Low stock → Brass coupling**. Three units are on hand, below the minimum of five. **Create order** suggests seven to bring expected stock to ten. Enter a project if you want to follow its costs.
2. In **Purchasing**, receive three units on the new order. Enter a lot such as `A1`. Four units remain open. The draft no longer suggests another purchase.
3. Select **Bill** on the order. Try seven units, then three at $10. Both fail the match. Enter an invoice reference and post three at $8. In **Supplier bills**, record the $24 payment. These are local records. No email, order or payment is sent.
4. Open **Inventory → Brass coupling → Activity → Receipt**. See stock move from three to six and inspect both sides of the $24 posting.
5. Issue two units from lot A1 to a job. In **Reports**, group by project to see the $16 material cost. Export the filtered result to CSV.

For an empty workspace, choose **Atlas Supply → Open my books → Create company**. On a small screen, open **Menu** first. **New company** adds a company to the selected database. **Try sample data** switches back.

## Set up purchasing

1. In **Inventory → Import CSV**, download the template. Enter whole quantities, dollar prices, a unit of measure and supplier lead days. Check the preview before posting. Each batch adds up to 500 new items. Duplicates stop the whole batch. Use **Edit item** for an existing SKU. The item history keeps prior settings and reasons.
2. In **Contacts**, add a customer or supplier. The combination of name and type identifies one contact. Supplier terms apply to new bills. Customer terms fill in on new quotes. The directory also includes names from existing records.
3. Open **Purchasing → Supplier quotes** to compare cost and lead time. In **New purchase order**, choose one supplier, enter the quantities and check the promised date. Use **View and print purchase orders** to print or save as PDF locally. Orders created directly from item details use the catalog price and have no promised date.
4. Receive by line. **Match invoice** posts multiple received lines together under one invoice number. Enter zero for a line to exclude it. Use **Supplier bills** to record full or partial payments by line. Review **Overdue lines** and **Supplier performance** for dated orders.

## Find, move and value stock

1. **Warehouse → New bin** creates a location. Enter an existing warehouse name to add a shelf, or a new name to open another warehouse. Earlier stock starts in Main / General. A keyboard scanner can enter a barcode in search. Check the matching SKU before posting.
2. Receive into a bin. For a serialized item, start with zero stock and record one serial at a time. A pack of ten means ten base units. The order, receipt, cash sale and job forms can convert whole packs to units. The posted quantity, price and inventory all use base units.
3. Use **Move** to transfer stock and its cost between bins. Use **Count** to enter what you found for one bin, lot and serial. Enter zero to remove all units there. Use **Record count** for an unlisted location or new serial. An increase uses catalog cost. A decrease uses recorded cost. Correct a count by counting again, or a transfer by moving stock back. Include a reason.
4. **Ledger difference** compares the whole company's stock value with the Inventory account. Check that it is zero. Open the item and select an activity to see bin movements and matching journal lines. A CSV export is a view. Use a backup for a complete copy of costs and history.
5. **Purchasing → Estimate demand and safety stock** projects the last 30 days of sales and job use, net of returns against those entries. Adjust extra days to see an estimate rounded up to packs. It counts all incoming stock and can understate shortages when orders are late or history is short. This calculation never places orders.

Choose a costing method when creating an item. This choice stays fixed. Standard keeps the catalog unit cost and posts price and freight differences to Purchase price variance. FIFO uses the oldest available receipt first. Moving average pools remaining value. Both actual-cost methods work within the selected bin, lot and serial. They include freight recorded as paid in cash on that receipt. Fractional cents round on withdrawal and the last units take the remainder. The inventory list shows average carrying cost when stock is available. Item details show the catalog cost.

## Sell and collect payment

For an immediate cash sale, choose **Sales → New sale**. Open the entry in Cash sales for a printable receipt. To sell on terms, try this example in the sample company.

1. Open **Sales → Add opportunity**. Choose Ball bearing 6204, enter five units at $5 and set terms to 30 days. Save, then **Make quote**. You can also start with **New quote**.
2. Choose **Reserve stock** and select the bin. The order holds five units. Open the sales order number for a picking list. You can release unshipped units if the customer cancels.
3. Choose **Ship** and enter three. Open the shipment for a packing slip. Two units remain reserved. Undo an incorrect shipment before invoicing.
4. Select **Invoice**. The three shipped units create a $15 invoice. Record a $12 payment. The customer owes $3.
5. Choose **Return goods** for one unit and enter a reason. A $5 credit memo puts the unit back and leaves $2 due to the customer. **Record refund** settles the balance. The remaining two units are still reserved until you ship or release them.
6. Open **All sales documents and corrections** to print the settled invoice, trace the journal or correct a cash entry. To return a paid order use the invoice's **Return goods** action there. Reverse later cash entries first when needed. Each action is local. No funds move.

Each quote covers one item, one bin and one lot, or one serialized unit. Invoice each shipment in full. Terms use calendar days starting on the invoice posting date. Enter an optional sales tax percentage on the invoice or cash sale. A shipment moves cost from Inventory to Shipped not invoiced. Invoicing recognizes sales, receivables and cost of goods sold. The sales CSV contains separate steps, including quotes and shipments. Use journal reports to total revenue.

## Check a month of books

Try a new sample company. Open **Statements** and choose a completed month. If bookkeeping controls are hidden, enable them in **Company setup**. A posting date starts at today in UTC. Enter the intended date on every test entry. The app records the actual entry time separately.

1. Choose **Add account** and create Rent as an expense. Under **Opening balances**, debit Cash $1,000 and credit Opening equity $1,000. Enter a reason and post. Add opening stock through Inventory to preserve its quantities and costs.
2. Choose **Journal entry**. Debit Rent $65 and credit Cash $65. Give the entry a reference. Choose **Set budget** and enter $70 for Rent. Profit and loss should show rent $5 under budget, with a $65 net loss. Choose **View** to inspect an account's entries.
3. Choose **Reconcile bank**, select Cash, enter a $935 ending balance, and check the two entries on the statement. The difference must be zero. Unchecked entries remain available for a future statement. View the saved match in **Bank statements**. To correct a match, undo the latest statement first.
4. Review **Trial balance**. Debits and credits are each $1,065. The balance sheet shows $935 in assets and $935 in equity. **Who owes what** groups open bills and invoices by days overdue at period end. **Cash flow** lists movements by account and estimates cash 30 days after period end assuming all amounts due are settled. It excludes new business.
5. Back up. Choose **Close period** and enter the last day of the month with a reason. Another posting dated that month should fail. Closing December 31 locks the calendar year. The balance sheet carries prior earnings separately. Reopening removes the whole company lock and records a reason. After corrections, close through the intended date again.

**Sales tax** shows tax on customer transactions and related adjustments. Enter a single percentage per sale or invoice, with at most two decimal places. A return restores the original tax proportionally. Cash and bank entries use the built-in Cash account for sales, collections, supplier payments and freight. To move money between accounts, use a journal entry. The prototype has no bank connection, tax lookup, filing service or jurisdiction-specific rules.

## Correct a mistake

Open an item's activity or select the entry number in a table. Cancel remaining units on an order, reverse a mistaken posting, or record a partial customer or supplier return. Review the amount, enter a reason and confirm. Open the original entry again to see the linked correction. A reversal retains all original records. No external payment or refund takes place.

For a partially or fully paid supplier invoice reverse all payments first, then the bill. A receipt reversal reopens units for delivery. A supplier return closes those units. Both require enough unbilled quantity on the order and enough stock in the original bin and lot. FIFO also requires the original receipt layer. A reversal undoes recorded freight and requires the original cost. A return leaves freight paid and posts cost differences to variance. If part has already been returned, use a return for any remainder.

Open **Company setup** to choose purchasing, warehouse controls, sales, jobs and bookkeeping. Turning a workflow off blocks new work and keeps history, reports and corrections. Re-enable it to finish outstanding orders.

## Data and operating limits

- The default folder is `.freerp` under your home directory. `sample.sqlite` and `books.sqlite` are separate. Keep the directory private. The server listens on IPv4 loopback. Anyone with local access can read or modify the records. There are no logins, permissions or database encryption. Do not expose the port to a network.
- **Download data** exports all companies in the selected database as JSON. **Export CSV** exports the current view. **Purchasing → Download draft** groups replenishment suggestions by supplier. For a restorable snapshot choose **Company setup → Back up now**. Read the [backup and upgrade guide](docs/recovery.md) before upgrading.
- Reorder when unreserved stock plus outstanding units falls below the minimum. Round the gap to target up to a full pack. All stock moves in whole units. Opening stock uses the unnamed lot. Every sale or job issue checks availability in its selected lot.
- The journal uses integer USD cents, cash sales, exact invoice matching and partial or full bill-line payments. Each command posts atomically. For standard costing, a receipt at a quoted price posts the difference from standard inventory cost to Purchase price variance. Reports sum selected records across a common chart. Combined companies have no currency translation or internal eliminations.
- Use test records. A local operator can reopen periods. The cash report lists movements without classifying operating, investing and financing activities. The app reads the full database into the browser. It has not been validated for live financial books or shared operation.

## Local API v1

Read `GET /api/v1/sample` or `GET /api/v1/books` with header `X-freeRP: 1`. Each returns entities, items, lots, orders, bills, events and journal lines. Send a single JSON command to the same URL with `POST`, `X-freeRP: 1`, `Content-Type: application/json` and `If-Match` set to the ETag from that database’s latest GET. A successful post returns HTTP 201 and an ID. A 400 indicates invalid input. After a 409, reload and review the records before retrying.

| type | Required fields in addition to type |
|---|---|
| entity | name |
| item | entityId, sku, name, supplier, qty, min, target, pack, cost, price |
| editItem | entityId, itemId, name, supplier, min, target, pack, price, leadDays, reason |
| contact | entityId, kind (customer or supplier), name. Optional contact, phone, email, address, terms in days |
| import | entityId, items (array of new item fields, including optional unit and leadDays) |
| quote | entityId, itemId, supplier, cost, leadDays |
| purchase | entityId, promised (YYYY-MM-DD), lines (itemId, qty, optional quoteId) |
| match | entityId, purchaseId, ref, lines (orderId, cost, qty) |
| order | entityId, itemId, qty |
| bin | entityId, warehouse, name |
| transfer | entityId, itemId, binId, toBinId, qty, reason |
| count | entityId, itemId, binId, qty (actual quantity), reason |
| receive | entityId, orderId, qty. Optional freight in cents |
| bill | entityId, orderId, ref, qty, cost |
| pay | entityId, billId. Optional amount in cents, defaulting to remaining balance |
| sale | entityId, itemId, qty, party |
| issue | entityId, itemId, qty, project |
| lead or estimate | entityId, itemId, party, qty. Optional price and terms. An estimate can instead reference a lead with eventId |
| reserve | entityId, eventId of quote, binId, lot and serial as applicable |
| decline or release | entityId, eventId, reason |
| ship | entityId, eventId of reservation, qty |
| unship | entityId, eventId of uninvoiced shipment, reason |
| invoice | entityId, eventId of shipment |
| collect or refund | entityId, eventId of invoice, amount in cents |
| credit | entityId, eventId of invoice, qty, reason |
| undoCash | entityId, eventId of collection or refund, reason |
| cancel | entityId, orderId, reason |
| reverse | entityId, eventId, reason |
| return | entityId, eventId, qty, reason |
| account | entityId, name, kind (bank, asset, liability, equity, income or expense) |
| opening or journal | entityId, reason, lines (each with account and debit or credit in cents) |
| reconcile | entityId, account, through, ending in cents, eventIds, reason |
| undoReconcile | entityId, account, statementId, reason |
| budget | entityId, account, month (YYYY-MM), amount in cents |
| close | entityId, through (completed month end), reason |
| reopen | entityId, reason |
| modules | entityId, enabled (array containing any of purchasing, warehouse, sales, jobs, finance) |

Event commands accept postingDate (YYYY-MM-DD), defaulting to the current UTC date. Imports open stock on the current day. Enter transactions in date order. Closed dates, future dates and dates preceding related activity are rejected. Bills and matched invoices can specify terms in days. Cash sales and invoices accept taxRate in hundredths of a percent. For 8.25% send 825.

IDs, quantities and amounts are JSON integers. Send cost and price in cents. Text is limited to 120 characters. Event tags include person, department and project. Items accept optional costing (standard, fifo, average), serialized (boolean), and barcode. Receipts, sales, issues, counts and transfers accept binId, lot and serial. Bin defaults to the first location. Serialized items require a serial. Stock, bins and moves are included in state. Lot names are case-sensitive. Empty means unassigned. A purchase links its purchaseId to separate orderId values in purchaseLines. Batch import and match commands return an array of IDs. The browser uses this same interface.

## Research and contributions

See the [positive workflow comparison](docs/strengths.md) and [implementation and evidence record](docs/evidence.md). The reorder rule builds on the ClearCounter pilot. The application is an independent implementation. To contribute, include a small reproducible example with fictional records, add a test for any posting change and run `npm test`. Keep private databases and exports out of source control.
