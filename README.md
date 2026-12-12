# freeRP

A local, open-source ERP for small parts distributors and service shops. Follow a part from a purchase order through receiving, a matched supplier bill, a cash sale or a job. Open any item’s activity to see the stock change and its debit and credit together.

**0.3.0 · Single-operator preview · [MIT license](LICENSE)**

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
2. In **Contacts**, add a customer or supplier. The combination of name and type identifies one contact. Terms are stored for reference. The directory also includes names from existing records.
3. Open **Purchasing → Supplier quotes** to compare cost and lead time. In **New purchase order**, choose one supplier, enter the quantities and check the promised date. Use **View and print purchase orders** to print or save as PDF locally. Orders created directly from item details use the catalog price and have no promised date.
4. Receive by line. **Match invoice** posts multiple received lines together under one invoice number. Enter zero for a line to exclude it. Use **Supplier bills** to record payments by line. Review **Overdue lines** and **Supplier performance** for dated orders.

## Correct a mistake

Open an item's activity or select the entry number in a table. Cancel remaining units on an order, reverse a mistaken posting, or record a partial customer or supplier return. Review the amount, enter a reason and confirm. Open the original entry again to see the linked correction. A reversal retains all original records. No external payment or refund takes place.

For a paid invoice reverse the payment first, then the bill. A receipt reversal reopens units for delivery. A supplier return closes those units. Both require enough unbilled quantity on the order and enough stock in the lot. If part has already been returned, use a return for any remainder.

Open **Company setup** to choose purchasing, sales and jobs. Turning a workflow off blocks new work and keeps history, reports and corrections. Re-enable it to finish outstanding orders.

## Data and operating limits

- The default folder is `.freerp` under your home directory. `sample.sqlite` and `books.sqlite` are separate. Keep the directory private. The server listens on IPv4 loopback. Anyone with local access can read or modify the records. There are no logins, permissions or database encryption. Do not expose the port to a network.
- **Download data** exports all companies in the selected database as JSON. **Export CSV** exports the current view. **Purchasing → Download draft** groups replenishment suggestions by supplier. For a restorable snapshot choose **Company setup → Back up now**. Read the [backup and upgrade guide](docs/recovery.md) before upgrading.
- Reorder when on-hand plus outstanding units falls below the minimum. Round the gap to target up to a full pack. All stock moves in whole units at fixed cost. Opening stock uses the unnamed lot. Every sale or job issue checks availability in its selected lot.
- The journal uses integer USD cents, cash sales, exact invoice matching and full bill-line payments. Each command posts atomically. A receipt at a quoted price posts the difference from standard inventory cost to Purchase price variance. Reports sum selected records across a common chart. Combined companies have no currency translation or internal eliminations.
- Use test records. There are no period locks, tax calculations or bank reconciliation. The app reads the full database into the browser. It has not been validated for live financial books or shared operation.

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
| receive | entityId, orderId, qty |
| bill | entityId, orderId, ref, qty, cost |
| pay | entityId, billId |
| sale | entityId, itemId, qty, party |
| issue | entityId, itemId, qty, project |
| cancel | entityId, orderId, reason |
| reverse | entityId, eventId, reason |
| return | entityId, eventId, qty, reason |
| modules | entityId, enabled (array containing any of purchasing, sales, jobs) |

IDs, quantities and amounts are JSON integers. Send cost and price in cents. Text is limited to 120 characters. Event tags include person, department and project. Receipts, sales and issues also accept lot. Lot names are case-sensitive. Empty means unassigned. A purchase links its purchaseId to separate orderId values in purchaseLines. Batch import and match commands return an array of IDs. The browser uses this same interface.

## Research and contributions

See the [positive workflow comparison](docs/strengths.md) and [implementation and evidence record](docs/evidence.md). The reorder rule builds on the ClearCounter pilot. The application is an independent implementation. To contribute, include a small reproducible example with fictional records, add a test for any posting change and run `npm test`. Keep private databases and exports out of source control.
