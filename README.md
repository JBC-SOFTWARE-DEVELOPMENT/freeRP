# freeRP

A local, open-source ERP for small parts distributors and service shops. Follow a part from a purchase order through receiving, a matched supplier bill, a cash sale or a job. Open any item’s activity to see the stock change and its debit and credit together.

**0.31.0 · Local integrated preview · [AGPL-3.0 code](LICENSE) (`Copyright (c) 2026 JBC Software Development LLC`, [NOTICE](NOTICE)) · [CC BY 4.0 tax data](docs/payroll.md#data-and-licensing)**

All features are free forever, with unlimited users and no seat licensing. You control the local database, backups and exports. The [project rules](AGENTS.md) apply to every module. See [the roadmap](docs/roadmap.md), [release checks](CONTRIBUTING.md) and [security guidance](SECURITY.md).

## Try the ten new workflows

Use **Company setup** in a fresh practice workspace to select features. Receivables follows the Sales switch. CRM requires the practice books and an owner sign-in. The other modules cover consolidation, service contracts, engineering, expenses, planning, quality, shipping and treasury. See the [combined practice checks](docs/integration.md) and [upgrade instructions](docs/recovery.md#upgrade-to-the-integrated-preview).

## Try CRM and customer support

**Use a fresh practice workspace.** Keep practice data separate from regular books. Start with option **2** in the launcher. Choose **Open my books** in that practice copy, then create a fictional company. Only the owner can open CRM.

1. Under **Company setup**, enable **CRM and customer support** and **Sales**. Add an inventory item priced at $3.50.
2. Open **CRM → New opportunity**. Enter a title, customer and representative. Use ten units and keep the default 25% probability. The $35 opportunity contributes $8.75 to the forecast. Change the stage to Proposal for $17.50. For an estimate without products, remove all item lines and type a value.
3. Choose **Convert to quote** on a product opportunity. Check quantities and prices. A single Sales quote is linked in both directions. Quoting does not mark the deal won or change stock. Use **Stage** to record the actual outcome. A loss needs a reason.
4. Open a support case, then use **Log activity** on that row. Complete the follow-up, enter the resolution and print the case. These are local records. No message is sent. Default deadlines are 1, 2, 5 and 10 calendar days for critical, high, medium and low severity. Dates use UTC. Changing severity later keeps the agreed deadline.
5. Search to narrow the tables and **Export CSV**. The pipeline and case reports cover the whole company. CRM change history identifies the signed-in owner. Rep and agent names are descriptive labels. Turning CRM off preserves read access to existing records. Owner JSON and backups contain private CRM history.

## Run it

Use [Node.js](https://nodejs.org/) 24.2 or newer. Tested on Windows with Node 26.13.1. There are no npm packages to install or external services to configure.

**On Windows**, extract the whole ZIP, open the freeRP folder and double-click **Start freeRP.cmd**. Choose **2** to practice with fictional records in a new folder. Choose **1** to open the regular data folder. Keep the window open. If the browser does not open, copy the local address shown in the window into your browser. Press Ctrl+C in the window to stop the server.

On other systems, open a terminal in the extracted freeRP folder and run `node launcher.mjs` for the same menu. See [the menu and common problems](docs/recovery.md#use-the-start-menu) for backups and recovery. To skip the menu and open the regular folder directly, run the following.

```sh
node server.mjs
```

Open [freeRP on this computer](http://127.0.0.1:4317/). Stop the server with Ctrl+C. Run `node --test` to check the ledger and API. The optional `PORT` and `FREERP_HOME` environment variables change the port and database folder.

### Create your owner account

On the first visit, open `setup-code.txt` inside the data folder printed in the startup window. On Windows, enter `%USERPROFILE%\.freerp` in File Explorer for the regular default folder. Each practice workspace has its own setup file. Copy the code into **Create owner account**, choose a username and enter a private passphrase of 15 to 256 characters twice. Keep the passphrase safe. This preview has no forgotten-owner reset. freeRP removes the code file after setup. Never send the code to anyone.

The owner controls all companies and the sample. Use fictional records on a trusted computer. Keep the server local.

## Try one transaction

On first use, Atlas Supply has twelve fictional items. The sample keeps your changes.

1. Open **Inventory → Low stock → Brass coupling**. Three units are on hand, below the minimum of five. **Create order** suggests seven to bring expected stock to ten. Enter a project if you want to follow its costs.
2. In **Purchasing**, receive three units on the new order. Enter a lot such as `A1`. Four units remain open. The draft no longer suggests another purchase.
3. Select **Bill** on the order. Try seven units, then three at $10. Both fail the match. Enter an invoice reference and post three at $8. In **Supplier bills**, record the $24 payment. These are local records. No email, order or payment is sent.
4. Open **Inventory → Brass coupling → Activity → Receipt**. See stock move from three to six and inspect both sides of the $24 posting.
5. Issue two units from lot A1 to a job. In **Reports**, group by project to see the $16 material cost. Export the filtered result to CSV.

For an empty workspace, choose **Atlas Supply → Open my books → Create company**. On a small screen, open **Menu** first. **New company** adds a company to the selected database. **Try sample data** switches back.

### Find records and check dates

Large lists show 100 rows at a time. Choose **Next**, **Previous** or a page number. Search checks the entire list and returns to page one. Try a SKU in **Ledger** or **Sales**. In Sales, check both the matching documents and cash sales. **Export CSV** includes matching rows across all pages. The inventory screen shows the value per unit held. Its CSV keeps the catalog cost in **Unit cost** so the column remains usable when importing.

Use Tab to reach a wide table and the arrow keys to scroll. On narrow screens, open **Menu** to reach the company selector and press Escape to return. Staff can search the work records their role can access. The posting date controls sales, jobs, receipt timeliness and demand history. **Trace** shows when a person actually recorded an entry.

## Set up purchasing

1. In **Inventory → Import CSV or Excel**, download the CSV template or use its row 1 headers in an Excel worksheet. Enter whole quantities, dollar prices, a unit of measure and supplier lead days. Check the preview before posting. Each batch adds up to 500 new items. Duplicates stop the whole batch. Use **Edit item** for an existing SKU. The item history keeps prior settings and reasons.
2. In **Contacts**, add a customer or supplier. The combination of name and type identifies one contact. Supplier terms apply to new bills. Customer terms fill in on new quotes. The directory also includes names from existing records.
3. Open **Purchasing → New purchase order** to choose one supplier, review payment terms defaulted from **Contacts**, set estimated freight, delivery terms, ship-to location, and notes, and review the printable preview. Use **Confirm ACK** to record the supplier's confirmed delivery date (automatically feeding **Manufacturing** MRP arrival alerts). Use **Hold** / **Release hold** with a reason code to pause warehouse receiving, **Revise** for audited change orders (preserving Rev 0 and honoring closed periods), and **New blanket PO** / **Release call-off** for long-term vendor contracts. Use **Print PO** in the preview modal to print or save locally as PDF. Orders created directly from item details use the catalog price and default terms.
4. Receive by line. **Match invoice** posts multiple received lines together under one invoice number. Enter zero for a line to exclude it. Review **Overdue lines** and **Supplier performance** for dated orders.
5. Open **Supplier bills** to manage all PO-matched invoices and non-PO expense bills (`Utilities`, rent or services) together: click **New expense bill** to record multi-line vendor expenses into **Accounts payable** with contact-defaulted terms, use **Hold** / **Release hold** to pause payment on disputed bills, apply **Credit memo** offsets, **Void** unpaid expense bills, and open **Payment run** to simulate an eligible payment proposal (showing held exceptions separately), execute a batch check/ACH run (`RUN-...`) from any bank account and print a `.proc-paper` remittance register.

## Import an Excel catalog

1. Use a plain `.xlsx` workbook or UTF-8 CSV up to 1 MiB. Start row 1 with **Item, SKU, Supplier, On hand, Reorder at, Target, Pack, Unit cost, Price**. Optional columns are **Unit, Lead days, Barcode, Costing, Serialized, Additional units**. Copy values without formulas. Set SKU and Barcode to Text **before** typing identifiers such as `000129`. If Excel already removed leading zeros, re-enter the full code.
2. Choose the file and select the worksheet if prompted. freeRP reads the workbook locally in your browser. Clear filters, show hidden rows and columns, unmerge cells and keep values in the first 64 columns. Special number formats, dates and formula cells can prevent import. For a complex workbook, copy the catalog values to a new worksheet using General, Number and Text formats. Only visible worksheets appear. The reader allows up to 8 MiB of expanded workbook contents and 512 archive entries.
3. Review the item count, quantities, prices, barcodes and opening stock value. Change worksheets to replace the preview. Choose **Import items** once. Only validated item records go to the local server. A failed row leaves stock and journals unchanged. Review the posted opening balances in **Ledger**.

This is a one-time import of new items. Keep your original files. Formulas, live Excel synchronization, legacy `.xls` and password-protected workbooks are unsupported.

## Buy and sell in different units

If you count individual filters but order cases, set **Unit of measure** to `each`. Under **Additional units**, enter `Box=6; Case=24`. Use **Pack size** for the standard reorder multiple. Prices and costs are always per base unit.

1. Select **Case** under **Quantity entered in** on an order. Enter 2. Check for 48 base units before posting. If a suggested quantity cannot be converted exactly, enter the quantity yourself.
2. Receive 4 boxes, or 24 filters. The remaining order is 24 filters. Sell 2 boxes for cash and issue 1 box to a job. With 2 filters on hand at the start, 8 remain. At a standard cost of $1.25 each, inventory should total $10 for that item.
3. Change the box size in **Edit item**, giving the reason. The earlier receipt still shows 4 boxes at 6 each. A pending purchase with a changed conversion must be reviewed again. Reject or cancel the pending request and submit a fresh one.

Additional sizes use whole multiples from 2 to 1,000,000. The converted quantity cannot exceed 1,000,000. Receive and sell serial-tracked items individually. Requisitions, supplier offers, bills, warehouse counts, transfers, customer quotes and corrections use base units.

## Ask suppliers for prices

A requisition is an internal list of what you need. A request for quotation (RFQ) asks one supplier for prices. Neither changes stock, places an order or moves money. Try this in the sample as owner or use separate roles in a fictional company.

1. Under **Purchasing → New requisition**, enter a needed date and an internal reason. Enter two units for one item and three for another. Leave the other quantities blank. A **Parts requester** can also submit from their workspace and track their own requests without seeing prices or competing suppliers.
2. As buyer or owner, open the REQ number and choose **Ask for a quote**. Enter a supplier, reply deadline and any instructions the supplier should see. Choose **Prepare request → Print request** to print or save a PDF. Repeat for a second supplier. The internal reason, project, department, prices and other suppliers stay off the printout. Check the supplier note before sharing it. freeRP sends nothing.
3. Use **Record offer** next to the first supplier. Enter a reference, delivery date after the required date, a validity date and prices of $3.50 and $4.00. Record the second supplier at $3.80 and $4.00 with delivery on time. Compare the late $19 offer with the $19.60 alternative. A new reference for the same supplier replaces their previous offer and preserves it for review.
4. Choose **Review**, explain the choice and submit. Buyers need approval. Owners follow their **Team → Approval rules**. While a decision is pending, cancel or reject it before revising the request. An expired offer, a past delivery date or a changed item name stops posting. If the requirement changes, withdraw it with a reason and create a fresh one.
5. After approval, find the order under **View and print purchase orders**. Open its entry from the item's activity and follow the REQ link to the original quantities, offers and selection reason. Receive and match invoices as usual.

Each offer covers the whole request in USD. The current workflow chooses one supplier for all lines and records quoted unit prices only. The reply deadline is a requested date. Late replies can be entered. Dates use UTC. An order cancellation leaves the original award in history. Start a new requisition for any replacement. Disabling **Purchasing and supplier bills** pauses new requests, replies and approvals.

## Find, move and value stock

1. **Warehouse → New bin** creates a location with an optional **Zone / aisle** and **Location role** (`Storage`, `Receiving`, `Picking` or `Quarantine`). Click **Edit** on any bin to update its zone or role. A keyboard scanner can enter a barcode in search. Check the matching SKU before posting.
2. Receive into a bin. Use **Hold** on a stocked bin/lot/serial with a hold code (`QC`, `Damaged`, `Expired`, `Recall`, `Other`) and reason to quarantine inventory; quarantined stock stays visible on hand but is excluded from sales, reservations, job issues and manufacturing builds until **Release hold** is posted. Use **Scrap** (`Stock adjustments / Inventory`) for damaged or expired units that cannot return to stock, and **Expiry** on any lot to track expiration dates in **Lot expiration watch**.
3. Open **New cycle count** to snapshot stocked locations into an audited **Cycle count sheet** (`CC-…`, standard or blind mode). Print the sheet cleanly, enter counted quantities under **Enter counts**, review variances and choose **Post adjustments** with an approval reason (or **Cancel**). Direct **Move** and **Record count** remain available with live unheld-stock previews.
4. **Ledger difference** compares the whole company's stock value with the Inventory account. Check that it is zero. Open the item and select an activity to see bin movements and matching journal lines. A CSV export is a view. Use a backup for a complete copy of costs and history.
5. **Purchasing → Estimate demand and safety stock** projects the last 30 days of sales and job use, net of returns against those entries. Adjust extra days to see an estimate rounded up to packs. It counts all incoming stock and can understate shortages when orders are late or history is short. This calculation never places orders.

Choose a costing method when creating an item. This choice stays fixed. Standard keeps the catalog unit cost and posts price and freight differences to Purchase price variance. FIFO uses the oldest available receipt first. Moving average pools remaining value. Both actual-cost methods work within the selected bin, lot and serial. They include freight recorded as paid in cash on that receipt. Fractional cents round on withdrawal and the last units take the remainder. The inventory list shows average carrying cost when stock is available. Item details show the catalog cost.

## Sell and collect payment

For an immediate cash sale, choose **Sales → New sale**. Open the entry in Cash sales for a printable receipt. To sell on terms, try this example in the sample company.

1. Open **Sales → Add opportunity** or **New quote**. Use **New price rule** to set customer-specific contracts or wildcard (`*`) volume tiers with optional start and end dates; quotes auto-apply the matching contract or tier price as you change customer, item or quantity.
2. Open **Set credit limit** to configure a customer's credit cap or place an immediate **Credit stop**. Choose **Reserve stock** to create a sales order; if open AR, unbilled shipments and open orders exceed the credit limit or a credit stop is active, freeRP automatically holds the order (`On hold · credit`). Choose **Hold** on any open order to pause shipping for pricing or compliance checks, and **Release hold** to resume fulfillment.
3. Choose **Ship** and enter the units leaving now, then **Invoice** to recognize sales, tax, COGS and receivables. Record full or partial payments in **Record payment**, or refund an overpaid balance.
4. For customer returns requiring inspection or write-off, choose **Create RMA** on an invoice (`RMA-...`) with reason codes and per-line **Restock** or **Scrap** dispositions, inspect and **View / print** the RMA sheet, then choose **Process RMA** to atomically credit the customer invoice and post any `Stock adjustments / Inventory` scrap entries. **Return goods** remains available for immediate direct restocks, and **All sales documents and corrections** prints settled invoices and traces cash reversals. Each action is local. No payment or message is sent.

### Combine several items and shipments

Start a **New quote** and choose **Add item** for each extra product. Check prices and payment terms. **Reserve stock** suggests quantities by bin, lot and serial number. You can change them. Each line must be covered in full. For items with serial numbers, reserve one unit per serial. **Ship** lets you send part now and leave the rest reserved by entering zero on those lines.

Choose **Invoice** on a shipment and tick any other shipments to include. Check the customer carefully. freeRP uses the exact customer name, company, payment terms, department and project to find matches. It cannot distinguish two customers with identical names. Each selected shipment is billed in full. The due date counts calendar days from the invoice posting date. The single optional tax rate applies to the whole invoice. The app rounds the running tax to cents and assigns each line the increase. A return restores that line's share of tax.

Use **Record payment** for the whole invoice or a partial payment. For **Return goods**, enter only the units coming back. They go back to their original locations. A credit reduces the entire invoice balance before a refund becomes due. Use **Trace** on the document and follow the linked entries for other lines. The sales CSV shows one row per entry and one balance per invoice. Use journal reports to total revenue. Shipment moves cost from Inventory to Shipped not invoiced. Invoicing recognizes sales, receivables and cost of goods sold.

For a full example with expected results, [rehearse a month and recover a copy](docs/pilot.md).

## Check a month of books

Try a new sample company. Open **Statements** and choose a completed month. If bookkeeping controls are hidden, enable them in **Company setup**. A posting date starts at today in UTC. Enter the intended date on every test entry. The app records the actual entry time separately.

1. Choose **Add account** and create Rent as an expense. Under **Opening balances**, debit Cash $1,000 and credit Opening equity $1,000. Enter a reason and post. Add opening stock through Inventory to preserve its quantities and costs.
2. Choose **Journal entry**. Debit Rent $65 and credit Cash $65. Choose **Operating** and give the entry a reference. Choose **Set budget** and enter $70 for Rent. Profit and loss should show rent $5 under budget, with a $65 net loss. Choose **View** to inspect an account's entries.
3. Choose **Reconcile bank**, select Cash, enter a $935 ending balance, and check the two entries on the statement. The difference must be zero. Unchecked entries remain available for a future statement. View the saved match in **Bank statements**. To correct a match, undo the latest statement first.
4. Review **Trial balance**. Debits and credits are each $1,065. The balance sheet shows $935 in assets and $935 in equity. **Who owes what** groups open bills and invoices by days overdue at period end. **Cash flow** lists movements by account and estimates cash 30 days after period end assuming all amounts due are settled. It excludes new business.
5. Back up. Choose **Close period** and enter the last day of the month with a reason. Another posting dated that month should fail. Closing December 31 locks the calendar year. The balance sheet carries prior earnings separately. Reopening removes the whole company lock and records a reason. After corrections, close through the intended date again.
6. Switch **Report** to **Fixed assets** (or click **Add fixed asset**) to capitalize long-term equipment onto **Fixed assets** against Cash, a loan or equity (recorded under **Investing** cash flows). Run monthly straight-line depreciation via **Run depreciation** (`Depreciation expense / Accumulated depreciation`) with a live proof preview before posting, and choose **Dispose** when retiring or selling an asset to recognize proceeds and **Gain or loss on asset disposal**.
7. Switch **Report** to **Recurring journals** (or click **New recurring template**) to save balanced monthly, quarterly or yearly entry schedules (`Rent`, accruals or prepaid amortizations), pause/resume anytime, and post scheduled runs in one click with **Post now**.

**Sales tax** shows tax on customer transactions and related adjustments. Enter a single percentage per sale or invoice, with at most two decimal places. A return restores the original tax proportionally. Cash and bank entries use the built-in Cash account for sales, collections, supplier payments and freight. To move money between accounts, use a journal entry. The prototype has no bank connection, tax lookup, filing service or jurisdiction-specific rules.

### Explain the change in cash

Open **Statements → Cash flow** and choose the month or full year. In the example above, $1,000 in opening entries less $65 in operating payments leaves $935. Opening is the balance carried from earlier dates. Transfers between your own cash and bank accounts appear in the detail and contribute zero to the change.

| Category | Example |
|---|---|
| Operating | Day-to-day business, including sales, refunds, supplier payments and rent |
| Investing | Buying or selling long-term equipment |
| Financing | Borrowing, paying down principal or receiving owner contributions |
| Needs review | Older manual journals and entries whose purpose is unclear |

Before closing, open an **Entry** to check its amounts. For an open manual journal choose **Categorize** or **Change category** and explain the decision. It applies to the original and any reversal. The history stays with the entry. Closing locks this choice even if a reversal comes later. The CSV includes the summary, every cash line and linked entry numbers.

Use one journal per purpose. Separate bank transfers from fees. A journal mixing money in and out with other accounts stays under **Needs review** even when its net is zero. Check these entries with a bookkeeper before relying on gross totals. This management report covers accounts marked Cash or bank. Confirm local reporting requirements separately.

## Build products from stock

Manufacturing is optional and starts turned off. Open **Company setup** and turn on **Manufacturing and work orders** to show **Manufacturing** in the workspace menu.

1. Open **Manufacturing → New bill of materials**. Select the finished product and add one or more component items with whole-unit quantities per finished unit. Sub-assembly items can have their own bills of materials; circular references across levels are blocked. The screen shows **Can make now** from unreserved stock and the estimated material cost per unit.
2. Open **Production schedule & station load → New work station** to record shop benches or lines and their daily capacity in minutes (1–1,440).
3. Open **New work order**, choose the bill of materials, enter the build quantity and optionally set a **Planned start**, **Due date**, **Work station** and **Planned minutes**. Serialized finished items build one unit per work order. Planned orders do not reserve component stock; **Material requirements (MRP)** explodes shortages across sub-assemblies, nets against unreserved stock, open purchase orders and open builds, warns when incoming supply arrives after the start date, and computes lead-time **Order / start by** dates.
4. Use **Plan sub-assembly** on a Make shortage to create a pre-filled sub-assembly work order, or **Create requisition for shortages** to send net-short purchased components to **Purchasing** as an internal requisition for review.
5. **Production schedule & station load** spreads each open work order's planned minutes across its start-to-due calendar days and flags overloaded station days, late starts and past-due orders. Use **Reschedule** on planned or in-progress orders to shift dates, station or planned minutes while preserving a signed schedule history.
6. Open a work order number (`WO-…`) to print or save a PDF pick list, or choose **Start build**. Starting checks current unreserved stock across bins, lots and serials and moves component value from **Inventory** into **Work in progress**.
7. Use **Add cost** while a build is in progress to apply labor minutes at an hourly rate and overhead to **Work in progress** against **Applied labor** and **Applied overhead**.
8. Choose **Finish build** and select the destination bin, optional lot or serial number. Moving-average and FIFO finished items capitalize the full **Work in progress** balance; standard-cost items receive at catalog standard cost and post any difference to **Production variance**.

You can cancel a planned, in-progress or completed work order as long as its finished stock has not moved or been reserved. Cancellation reverses applied costs, returns issued components to their original bins and cost layers, and stays available from **Trace** even if the manufacturing switch is later turned off. In this version, only the owner accesses Manufacturing.

## Manage jobs and service orders

1. Open **Jobs → New job** to create a **Time & materials** or **Fixed price** job or service order (`JOB-...`) for a customer, with estimated cost budget, payment terms defaulted from **Contacts**, schedule dates, site, manager, notes and optional initial task. Activate it immediately or later via **Status**.
2. Open **Tasks** to add scheduled checklist steps or mark tasks done. Use **Log cost** on active jobs to record hourly labor (`Applied job labor`), equipment (`Accrued job costs`), subcontractor charges or direct expenses (accrued or paid from `Cash`) against `Job costs`, marking each line billable or internal.
3. Use **Issue parts** on active jobs to pull unreserved bin/lot/serial inventory into the job at inventory cost while staging customer billable charges (defaulted from item selling price). Reversing an unbilled material issue removes it from the billable queue automatically.
4. Click **Job sheet** for a printable summary of budget vs. actual cost, gross margin, tasks, charges, issued parts, invoices and status log.
5. Use **Bill job** on active or completed jobs to invoice unbilled T&M lines or fixed-price milestones into **Job receivables** and **Job revenue** (with optional **Sales tax payable** and Net due date), then record partial or full collections under **Job invoices & collections**. Closing a job enforces completed tasks, collected invoices and open posting periods.

## Schedule equipment maintenance

Use **Maintenance** for equipment your company owns. Use **Jobs** for work you bill to customers. Maintenance starts off. Only the owner can schedule and log visits.

1. Open **Company setup**, tick **Equipment maintenance** and save. Use a practice company with bookkeeping on. In **Statements**, add an expense account named Machine service. Under **Fixed assets**, add a shop press acquired January 1, 2024 for $1,000 with Cash as the funding account.
2. Choose **Maintenance → Schedule service**. Select the press and enter Check alignment. Set the plan date to January 5, 2024, first due date to February 1 and repeat interval to 30 days. Enter zero days for a one-time repair. A provider tag is a label. The signed-in owner is recorded separately.
3. Choose **Log visit**. Enter January 30, 2024 as the actual service date, describe the work and record 45 minutes of downtime. The next check falls on February 29. Due counts use the UTC date when the page loads. Reminders stay in the app.
4. Enter $65.25 paid from Cash against Machine service. The visit and payment post together. Check the operating payment in **Statements → Cash flow**. The original asset cost stays $1,000. Enter zero if you recorded the expense elsewhere. No money is sent.
5. Open the visit's **Entry** to see the posting and asset purchase. To correct a visit, reverse the latest one with a reason in an open period. The schedule returns to the previous due date. **Stop** ends reminders for one plan. Disposing of the equipment ends all its reminders. A fully depreciated asset still in use can keep a schedule.

**Export CSV** includes plans and visits. Turning the workflow off keeps existing history, export and corrections available. New visits and plans require reactivation. No automatic dispatch, inventory issues or external notifications are included.

## Correct a mistake

Open an item's activity or select the entry number in a table. Cancel remaining units on an order, reverse a mistaken posting, or record a partial customer or supplier return. Review the amount, enter a reason and confirm. Open the original entry again to see the linked correction. A reversal retains all original records. No external payment or refund takes place.

For a partially or fully paid supplier invoice reverse all payments first, then the bill. A receipt reversal reopens units for delivery. A supplier return closes those units. Both require enough unbilled quantity on the order and enough stock in the original bin and lot. FIFO also requires the original receipt layer. A reversal undoes recorded freight and requires the original cost. A return leaves freight paid and posts cost differences to variance. If part has already been returned, use a return for any remainder.

Open **Company setup** to choose purchasing, warehouse controls, sales, manufacturing, maintenance, jobs and bookkeeping. Turning a workflow off blocks new work and keeps history, reports and corrections. Re-enable it to finish outstanding orders.

## Track time and leave

Use a new **practice workspace** with fictional people. Choose **Open my books** inside that copy. People uses its own staff sign-ins in the books database. It starts off and is unavailable in the shared sample.

1. Create a company. Turn on **Company setup → People, attendance and leave**. Choose **Team → Add staff**. The **Employee** role only has personal time, leave and assigned tasks. Existing roles can use the same time tools.
2. Choose **People → Add employee**, link a staff account and enter a name, job title and start date. Try January 1, 2024. Open the employee name later to see previous profiles or update the name and title. Disable access through Team.
3. Sign in as the employee and replace the temporary passphrase. Under **My time and leave**, choose **Enter time**. Use January 30, 2024 from 08:00 to 16:30 with 30 minutes of breaks. Choose **Request leave** for January 31 through February 2. Enter whole calendar days including weekends where appropriate. Keep personal medical, bank and tax information out of the records.
4. As the owner, refresh **People** and review both entries. Select a decision and enter a reason. Staff can see that reason. Approve the entries and choose January 2024. The approved totals should show one day worked, 8 hours and 1 leave day. February should show 2 leave days. The CSV for each month includes approved entries only. Time uses integer minutes. The file excludes activities, leave types and review notes.
5. Staff can withdraw pending entries or an open shift. Owners can reject an entry or void approval with a reason. Submit a replacement separately. Corrections stay in history. Re-export after a correction. Turning People off pauses new entries and approvals. History, withdrawal and voiding stay available.

For live attendance use **Clock in**, then **Clock out** after at least one working minute. Signing out keeps a shift open. The server uses local wall time to the minute. Shifts end at midnight at the latest. Record later hours separately. Check daylight-saving transitions manually. Leave and work cannot overlap. A pending request holds those dates until it is resolved.

**Privacy and limits.** The owner can see all company records. Staff can only see their own People records. The general JSON download excludes the People section unless you tick the private records box. It still contains staff accounts and other business history. Backups include everything. Store all exports privately. Private exports include wage estimates. Keep them with the owner. Attendance summaries exclude pay. See [practice payroll](docs/payroll.md) for supported calculations and limitations.

### Fractional leave, employment end dates and US wages

[Try a half day](docs/payroll.md#try-a-half-day), [record a last employment day](docs/payroll.md#end-employment) and [estimate a weekly or biweekly paycheck](docs/payroll.md#estimate-a-paycheck) from locked time. Estimates cover 2026 single-filer examples in all 50 states. State income uses annual brackets. Some source data is provisional. Check the assumptions before comparing results. This preview does not issue payroll or file taxes.

### Plan shifts and leave

1. In **People → Schedule shifts**, select the employee from the example above. Choose January 29 through February 1, 2024, Monday through Thursday, 08:00 to 16:30 with a 30-minute break. Enter a short work description. You can repeat across up to 366 days. Split overnight work at midnight. If any shift overlaps another for the employee, the entire batch stops.
2. Use **Week containing** to see Monday through Sunday. Staff see only their own shifts and approved leave. Tuesday should be covered and Wednesday and Thursday on leave. Friday shows approved leave even without a shift.
3. Choose **Set leave allowance** and enter 10 days for 2024 for the same leave type. Three approved days leave seven. Pending days appear separately. Each year counts its own days, including weekends within the request. Enter a revised full total and a reason to change the allowance. A negative balance prompts review but permits extra leave. The default makes all days available at once with no carryover.
4. Check Monday with the employee. If time is missing, ask them to submit it and review the entry. If no hours were worked, open the shift and record a review with a reason. Cancel incorrect shifts and enter replacements. Reasons are visible to the employee. Cancellation stays available when People is off.

A review adds no hours or wages. Only approved minutes inside the shift count toward coverage. When an entry spans shifts, each overlap deducts the full break because its timing is unknown. Check short shifts manually. Voiding an approval can reopen an exception.

### Earn leave monthly and carry unused days forward

In **People → Set leave allowance**, create a plan for each employee, leave type and calendar year. For 2025 choose **After each full month**, enter 12 days for the year and a carryover cap of 4. In the example above, 7 days remain in 2024. Four become available on January 1, five on February 1 and sixteen after December ends, assuming no more leave. A zero cap brings nothing forward.

freeRP uses the server's local date when you refresh. For monthly plans it multiplies annual days by full months completed since the later of January 1 or the employee start date, divides by 12 and rounds the running total down. A partial first month earns nothing. No scheduled task or online connection is needed. Plan the next year in advance. Without a plan there is no automatic grant for that year.

Only positive unused days from the previous year for the same person and type count. Carried days can carry again within each new cap. Earlier approvals, voids and plan revisions recalculate later balances. Pending days appear separately. Disabling a login does not change employment dates. Review the policy when someone leaves. Check these settings against your own leave rules.

## Prepare payroll time

1. As owner, open **People → Prepare payroll time**. Enter January 30 through February 1, 2024 for the example above. Both dates count. You should see 8 hours and 2 calendar days of leave. Select a numbered entry to check its source.
2. Resolve open shifts and pending submissions in that period. Missing, short and still scheduled shifts also block this download. Refresh after a shift ends. Compare each person's time with your schedule, including people whose sign-ins were disabled. If anyone has no approved entries, verify the omission before checking the box. A person who missed just one shift may still have approved time.
3. Choose **Download payroll time**. Look for 480 worked minutes and 2 leave days. Each row includes company, employee and source entry IDs. The **Export CSV** button at the top still exports the monthly attendance details separately.

If records changed, refresh and check the dates again. The private CSV is a snapshot. Replace it after corrections. Keep track of the periods you have used so you do not send overlapping dates for payment. freeRP does not send the file, classify paid leave or make payments.

### Lock a payroll period

1. As owner, review a period ending before today. Resolve all exceptions. You need at least one approved entry. Check any employees without approved records. Select **Lock payroll period**, give a reason and confirm. A download alone leaves the period open.
2. Use the same dates to download the saved payroll file. It keeps the original names, totals and entry IDs. Other payroll downloads cannot overlap a lock. The monthly attendance summary remains separate.
3. While locked, no one can add or change time, leave requests or shifts touching those dates in that company. This includes an entire request spanning multiple periods. Leave policies and profile updates remain independent. The lock does not close accounting books.
4. To correct an error, open the numbered period in **Payroll period history** and record a reason to reopen. History and reopening remain available with People off. Correct the entries, review and lock again. Retain the previous export for audit and replace it wherever it was used. Each lock has its own number and saved totals.

## Try a purchase with staff

1. As the owner, use the company menu to **Open my books**. Create a fictional company, add an item and open **Team → Add staff**. Give separate usernames to a Buyer, Purchase approver and Receiver. Use the same department spelling for all three. Blank gives access across departments within the selected company.
2. Give each person their temporary passphrase privately. It appears once. Each person must replace it before seeing records. Test with separate browser profiles on this computer or sign out between roles. Tabs in the same profile share a login.
3. As Buyer, request five units. As Purchase approver, refresh the request list, check the supplier and total, open the request, choose **Approve and post** and enter a reason. Only then can the Receiver record a delivery. Receive two and check that three stay open. As owner, open the item history to see the signed-in receiver and follow the order to the approval.
4. Add **Supplier billing** and **Payment approver** users. Match a bill for the two units and request payment. The payment approver reviews it separately. Approval records the payment locally. No money moves. **Cashier** can record a cash sale against available stock.

**Who reviews requests?** Staff purchases and supplier payments always require a different person. The first eligible reviewer in the department takes priority, followed by a company-wide reviewer, then the owner. To require review of the owner's own orders or payments, add the relevant reviewer and select **Team → Approval rules**. A requester cannot approve their own request. A change to the reviewed details requires cancellation and a fresh request. Turning off purchasing pauses approvals. Rejection, cancellation and history stay available.

The owner can assign a dated task, reset a staff passphrase or disable an account. Disabling ends the account's sessions. Cancel and resubmit any requests left with a disabled reviewer. A visible tab checks for tasks, requisition submissions and status changes, and approvals every 15 seconds. Choose **Refresh records** to see them. Refresh manually for new supplier replies. Staff have one role and company per username. Department limits apply to purchasing documents. Catalog and stock availability are shared within the company for roles that need them. Earlier records retain their original tags without assigning a verified operator.

## Data and operating limits

- The default folder is `.freerp` under your home directory. `sample.sqlite` and `books.sqlite` are separate. Keep the directory private. The server listens on IPv4 loopback. Application permissions cannot protect unencrypted files from someone with filesystem access. Do not expose the port to a network.
- **Download data** exports all companies in the selected database as JSON. **Export CSV** exports the current view. **Purchasing → Download draft** groups replenishment suggestions by supplier. For a restorable snapshot choose **Company setup → Back up now**. Read the [backup and upgrade guide](docs/recovery.md) before upgrading.
- Reorder when unreserved stock plus outstanding units falls below the minimum. Round the gap to target up to a full pack. All stock moves in whole units. Opening stock uses the unnamed lot. Every sale or job issue checks availability in its selected lot.
- The journal uses integer USD cents, cash sales, exact invoice matching and partial or full bill-line payments. Each command posts atomically. For standard costing, a receipt at a quoted price posts the difference from standard inventory cost to Purchase price variance. Reports sum selected records across a common chart. Combined companies have no currency translation or internal eliminations.
- Use test records. The owner can reopen periods. The owner's browser loads all companies. Staff receive a filtered view. Manufacturing uses whole-unit base quantities, even daily loading across calendar days without shift calendars, and proposal-only MRP requisitions without automatic purchasing. Testing includes a [5,000-event practice company](docs/capacity.md), staff browser profiles on one computer and two simultaneous sales against one remaining unit. Larger capacities, network deployments and live books remain unverified.

## Local API v1

**0.7 changes the client requirements.** Use `X-freeRP: 1` on every request and `Content-Type: application/json` for JSON posts. Set up the owner in the browser. POST `type=login` with `login` and `password` as JSON fields to `/api/v1/session`. Retain the session cookie. GET the same endpoint and use `actor.nonce` as `X-freeRP-Session` on authenticated requests. A user with `mustChange` must POST `type=password`, `previous` and `password` to the session endpoint and refresh the cookie and nonce. POST `type=logout` there to end access.

GET `/api/v1/books` for the current user's workspace. Only the owner can use `/api/v1/sample` or POST `/api/v1/backup`. To submit a command, POST to the same workspace with `If-Match` set to its latest ETag and a new `Idempotency-Key` (16–96 letters, digits, underscores or hyphens). Reuse the same key and identical JSON only to retry that exact submission. HTTP 201 with `pending: true` identifies an approval request. Other successful submissions return the result of the posted action. Check input on 400, renew a session on 401, review permissions on 403, reload and review conflicts on 409 and wait before retrying on 429.

| type | Required fields in addition to type |
|---|---|
| entity | name |
| item | entityId, sku, name, supplier, qty, min, target, pack, cost, price |
| editItem | entityId, itemId, name, supplier, min, target, pack, price, leadDays, reason |
| contact | entityId, kind (customer or supplier), name. Optional contact, phone, email, address, terms in days |
| import | entityId, items (array of new item fields, including optional unit and leadDays) |
| quote | entityId, itemId, supplier, cost, leadDays |
| requisition | entityId, needed, reason, lines (itemId, qty). Optional department and project |
| withdraw | entityId, requisitionId, reason |
| rfq | entityId, requisitionId, supplier, deadline. Optional message for this supplier |
| offer | entityId, requisitionId, rfqId, ref, promised, validThrough, lines (itemId, cost in cents) |
| purchase from offer | Use type `purchase` with entityId, offerId and reason. The server supplies lines, department, project and promised date |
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
| lead or estimate | entityId, itemId, party, qty. Optional price and terms. An estimate can instead reference a lead with eventId or use party and lines of itemId, qty and optional price |
| reserve | entityId, eventId of quote, binId, lot and serial as applicable. To split, provide lines of eventId, qty, binId and applicable lot or serial covering the entire quote |
| decline or release | entityId, eventId, reason |
| ship | entityId, eventId of reservation, qty for a single line or lines of eventId and qty |
| unship | entityId, eventId of uninvoiced shipment, reason |
| invoice | entityId, eventId of shipment. Optional shipmentIds array of whole shipments including eventId, taxRate in hundredths of a percent |
| collect or refund | entityId, eventId of invoice, amount in cents |
| credit | entityId, eventId of invoice, reason, qty for a single line or lines of eventId and qty |
| undoCash | entityId, eventId of collection or refund, reason |
| cancel | entityId, orderId, reason |
| reverse | entityId, eventId, reason |
| return | entityId, eventId, qty, reason |
| account | entityId, name, kind (bank, asset, liability, equity, income or expense) |
| employee | Owner links or updates userId in entityId with name, optional title and original since date |
| clockIn or clockOut | Staff only. Send entityId with activity and optional project to start. Send entryId and optional breakMinutes to end |
| timeEntry | Staff send entityId, firstDay, start and end in HH:MM (24:00 ends at midnight), activity, optional breakMinutes and project |
| scheduleShift | Owner sends entityId, userId, firstDay, lastDay, weekdays (Sunday 0 through Saturday 6), start, end, breakMinutes and activity |
| reviewShift | Owner sends entityId, shiftId, outcome (reviewed or cancelled) and reason |
| setAllowance | Owner sends entityId, userId, activity, year, days and reason. Optional accrual is annual, monthly or monthlyQuarter. Days and carryLimit use quarter-day increments |
| lockPayroll | Owner sends entityId, firstDay, lastDay, reason and checked=true if employees without approved records were reviewed |
| reopenPayroll | Owner sends entityId, periodId and reason |
| leaveRequest | Staff send entityId, firstDay, lastDay and activity for the leave type. For a single date send quarters (1 to 3) and start (HH:MM) for partial days |
| separate | Owner sends entityId, userId, lastDay, policy (review, forfeit or cancel) and reason |
| estimateWages | Owner sends entityId, periodId, userId, payDate, state (two-letter code), rate (hourly cents), ytd (prior cents), paid (leave minutes), override (combined state and local cents or null) and reason |
| timeDecision | entityId, entryId, reason and outcome. Staff can submit withdrawn. The owner can submit approved, rejected or voided |
| servicePlan | entityId, assetId, reason (task), due, intervalDays (0 for once, up to 3650), optional postingDate and person. Returns the plan entry ID |
| serviceDone | entityId, eventId of plan, reason, postingDate, optional person, downtime in minutes and amount in cents. Positive amounts require expense and bank account names |
| serviceStop | entityId, eventId of plan, reason and optional postingDate. Use reverse with the latest visit entry ID for a visit correction |
| opening or journal | entityId, reason, lines (each with account and debit or credit in cents). A manual cash journal can include cashClass of operating, investing, financing or review |
| classifyCash | entityId, eventId of an open manual cash journal, cashClass and reason. Owner only with bookkeeping enabled |
| reconcile | entityId, account, through, ending in cents, eventIds, reason |
| undoReconcile | entityId, account, statementId, reason |
| budget | entityId, account, month (YYYY-MM), amount in cents |
| close | entityId, through (completed month end), reason |
| reopen | entityId, reason |
| bom | entityId, itemId, reason, lines (itemId, qty per finished unit) |
| station | entityId, name, dailyMinutes (1 to 1440) |
| workOrder | entityId, eventId of BOM, qty, due (YYYY-MM-DD), reason. Optional project, department, stationId, plannedStart and plannedMinutes |
| rescheduleWork | entityId, eventId of planned or in-progress work order, plannedStart, due, plannedMinutes, reason. Optional stationId |
| startWork | entityId, eventId of planned work order, reason |
| workCost | entityId, eventId of in-progress work order, reason, and minutes with rate (cents/hr) and/or overhead (cents). Optional person |
| finishWork | entityId, eventId of in-progress work order, reason. Optional binId, lot and serial (required if serialized) |
| cancelWork | entityId, eventId of uncancelled work order, reason |
| modules | entityId, enabled (array containing any of purchasing, warehouse, sales, manufacturing, jobs, finance) |
| rules | entityId, purchases and payments (booleans for owner review) |
| decision | entityId, requestId, outcome (approved, rejected or cancelled), reason |
| assign | entityId, assignee (staff ID), title, due (YYYY-MM-DD) |
| resolve | entityId, taskId, note |

Items, item edits and imported items accept `conversions` such as `Box=6; Case=24`. An omitted setting on edit preserves the previous value. An empty string removes additional sizes. Supply `quantityUnit` with the exact configured name or `@pack` for a standard pack larger than one on an `order`, a regular `purchase` line, `receive`, `sale` or `issue`. Send the quantity as entered. Omit this field for base units. The server calculates the converted quantity. New converted events store `enteredUnit` and `unitFactor` alongside the base `qty`.

Event commands accept postingDate (YYYY-MM-DD), defaulting to the current UTC date. Imports open stock on the current day. Enter transactions in date order. Closed dates, future dates and dates preceding related activity are rejected. Bills and matched invoices can specify terms in days. Cash sales and invoices accept taxRate in hundredths of a percent. For 8.25% send 825.

IDs, quantities and amounts are JSON integers. Send cost and price in cents. Text is limited to 120 characters. Event tags include person, department and project. Items accept optional costing (standard, fifo, average), serialized (boolean), and barcode. Receipts, sales, issues, counts and transfers accept binId, lot and serial. Bin defaults to the first location. Serialized items require a serial. Stock, bins and moves are included in state. Lot names are case-sensitive. Empty means unassigned. A purchase links its purchaseId to separate orderId values in purchaseLines. Batch import and match commands return an array of IDs. The browser uses this same interface.

For grouped sales, the top-level `eventId` identifies the source document's first entry. Read `sales` in the workspace and select rows with that `documentId`. Use each row's `id` as the line's `eventId` in reservations, shipments or credits. Enter quantities in whole base units and omit zero lines. Only the first invoice entry carries its net `balance`. Other invoice lines have a null balance. One payment, refund or cash correction applies to the entire document. An invalid line cancels the whole submission.

## Payroll v2, Tax & 1099 Compliance, and BYO AI Assistant

1. **Practice payroll v2 (`People`)**: Configure employee pay basis (`hourly` / `salaried`), occupational activity rates (`saveComp`), and 2026 IRS Publication 15-T W-4 profiles (`single`, `married`, `hoh`, Step 2 checkbox, Steps 3/4a/4b/4c). Compute FLSA multi-rate overtime and reviewed payroll registers (`recordRegister` / `voidRegister`) with automatic active YTD tracking and printable `.proc-paper` practice pay stubs and register summaries. Still practice-only: no live tax filings, ACH transfers, or GL postings.
2. **Tax & 1099 (`#tax`)**: Configure effective-dated jurisdiction tax codes (`taxCodeSave`), customer exemption certificates (`taxExemptionSave`), masked-TIN 1099 vendor profiles (`vendorTaxSave`, `tinLast4` only), and periodic sales/use/VAT tax returns (`taxReturnCreate` -> `taxReturnFile` -> `taxReturnRemit` clearing `Sales tax payable` under Operating cash flows, or `taxReturnVoid`), with printable worksheets and 1099-NEC/MISC summaries.
3. **BYO AI Assistant (`#assistant`)**: Connect a local AI (Ollama, LM Studio, zero key) or bring your own OpenAI, Anthropic Claude, Google Gemini, OpenRouter, or custom HTTPS endpoint in one click. API keys are saved only inside local `ai-keys.json` (`0o600`), never inside SQLite databases, backups, or JSON exports. The Copilot context preview (`Inspect exact JSON context sent to AI`) excludes `people`, `users`, `teamLog`, TINs, and credentials, and all outputs are advisory-only in `aiRuns`.

## Research and contributions

See the [positive workflow comparison](docs/strengths.md) and [implementation and evidence record](docs/evidence.md). The reorder rule builds on the ClearCounter pilot. The application is an independent implementation. To contribute, include a small reproducible example with fictional records, add a test for any posting change and run `npm test`. Keep private databases and exports out of source control.

## Get involved

Every feature here is free for every user. Code, documentation, tests and real workflow feedback all help.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) before your first pull request.
- Start from an issue labeled **good first issue**, or one labeled **help wanted**.
- Report a bug or suggest a workflow with the issue templates.
- Follow the [code of conduct](CODE_OF_CONDUCT.md). Report problems privately to support@jbcdevelopment.dev.
- Report security problems through Private Vulnerability Reporting, not a public issue.

Use fictional records. Keep private databases, exports and credentials out of every issue and pull request.
