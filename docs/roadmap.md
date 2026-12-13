# freeRP build roadmap

Proposed sequence for a parts distributor or service shop, starting from 0.1.0. Each milestone ends with a test a business user can repeat. Versions indicate order, not delivery dates.

## Current progress

See [local releases](releases.md) for tested workflows through 0.11. Local sign-in, staff workspaces, approval controls, requisitions, printable requests for supplier quotes, Excel import, whole-unit conversions, multi-item quotes, split reservations and combined invoices work with fictional records. The [start menu](recovery.md#use-the-start-menu) opens a practice workspace or a separate restored copy. The [practice month](pilot.md) includes a close, recovery and settlement in the next period. Testing by a new operator on a separate machine, accessibility review, capacity checks, scanner and checkout hardware, independent bookkeeper review, local tax rules, formal cash flow classifications and a real parallel month remain open. All releases must meet the [six project principles](../AGENTS.md).

An owner can reorder, receive by lot, match a supplier bill, record installments, sell for cash and issue materials to a job. Staff can share selected duties on the same trusted computer. Journal entries and stock history share the same transaction. Reports group by company, project, department, person tag or signed-in user. The sample database is separate. See [verified scope](evidence.md) and [workflow research](strengths.md).

## First release track

| Milestone | Scope | Acceptance check |
|---|---|---|
| 0.2 · Corrections and recovery | Cancel outstanding order quantities. Reverse receipts, bills, payments, sales and job issues with linked entries and reasons. Block reversals when downstream activity would leave invalid balances. Add tested backup, restore and database migrations. | Order 7 brass couplings, receive 3, cancel the remaining 4. Stock stays at 6, outstanding falls to 0, and no new order is suggested. Reverse the unused receipt and cancel any reopened quantity. Stock returns to 3 and the suggestion returns to 7. Restore a backup and compare stock, open orders and account totals. |
| 0.3 · Business setup and purchasing | Maintain supplier, customer and item records. Add validated CSV import with a preview, units of measure, supplier-specific prices, lead times, multi-line POs, promised dates, printable documents and overdue lines. | Import a catalog with a duplicate SKU. Resolve the error before posting. Order three items from one supplier, receive two in part and see only outstanding quantities on the follow-up list. |
| 0.4 · Warehouse and costing | Warehouses, bins, transfers, counts, adjustments, barcode search, serials, supplier returns, pack conversion, safety stock estimates, standard cost, FIFO, moving average and receipt freight. | Receive one SKU at two prices, transfer stock, count it, return a damaged unit and trace a lot. Reconcile quantity and valuation to the journal by location. |
| 0.5 · Sales and collections | Opportunities, quotes, sales orders, stock reservations, picking lists, partial shipments, packing slips, invoices, payment terms, partial payments, returns, credits, refunds, cash receipts and overdue balances. | Ship part of an order, invoice only what shipped, collect a partial payment, process a return and reconcile remaining stock and customer debt. |
| 0.6 · Finance and close | Custom accounts, opening balances, posting dates, manual journals, due dates, partial payments, bank reconciliation, manual sales tax, trial balance, profit and loss, balance sheet, cash movements, budgets, a 30-day cash estimate and period locks. | Rehearse one month against a known set of books. Reconcile the bank, inventory, receivables and payables. Have a bookkeeper review the statements. Close the period and verify backdated posting is rejected. |
| 0.7 · Shared use | Add sign-in, company and role permissions enforced by the API, purchase approvals, separate payment authorization, user-attributed history, safe retries, department access, concurrent edits, notifications, assigned tasks and server-side filtering. Review deployment security before network access. | A receiver cannot approve payment or access another company's data through the UI, API or exports. Two users attempting the last available unit produce one sale. |
| 0.8 · Supplier selection | Requisitions, supplier-specific printable RFQs, complete bids and one linked purchase order under the existing approval rules. | Compare a late $19 offer with a timely $19.60 offer. Print each invitation privately. Approve the timely bid once and trace the order back to both replies. |
| 0.9 · Catalog and units | Import a selected Excel worksheet or CSV locally with a preview. Record the original units and conversion on orders, receipts, cash sales and job issues. | Import a leading-zero SKU, order two cases of 24 and receive four boxes of six. Change the box size and verify that the original receipt still shows 24 units. |
| 0.10 · Multi-item sales | Quote several products, reserve across locations and serials, ship in parts, combine shipments and settle the net invoice. | Reserve four bolts in two bins and two caps. Ship twice, invoice once, record a payment and a return. Restore the closed month and collect the remaining $14.10 in February. |
| 0.11 · Guided setup and recovery | Offer a local launch menu with fresh practice folders, backup checks, restore and reopening. Mark copies clearly before and after sign-in. | Restore a test company without overwriting the original. Stop and reopen the copy. Confirm that a damaged backup is refused. |
| 1.0 · Pilot exit | Validate upgrades, restore drills, installation, accessibility, performance at the pilot's data volume, operator training and support instructions. Resolve discrepancies found during a parallel month with the existing system. | A new operator can install, import, run the agreed workflows, close the month and restore on another machine. The pilot owner and bookkeeper accept the results. |

## Public open-source preview

The local repository has an MIT license, source tags, contributor and security guides, release notes and a test workflow. Public distribution, a maintained reporting channel, project website, community documentation, external CI runs and name review remain open.

1. Confirm name and license, review source and sample data for private information and third-party rights, and create a clean versioned baseline.
2. Add automated test runs, contributor guidance, a security reporting process, release notes, versioned upgrade instructions and a reproducible source archive.
3. Verify installation from a clean checkout. Label the release as a local preview for test data. Publish only after owner approval.

## Later modules, driven by pilot demand

- **Procurement planning** — supplier portals, sourcing automation and better demand forecasting. Multi-supplier awards, fractional orders and landed-cost comparisons remain open. Quotes, price comparisons, on-time metrics and a 30-day estimate are available locally.
- **Manufacturing and service** — bills of materials, work orders, labor, overhead, work in progress, material requirements planning, capacity scheduling, asset maintenance, depreciation, field service tickets and dispatch.
- **Group accounting** — currencies, exchange rates, account mapping, intercompany eliminations and parallel books. Move these forward if a pilot requires consolidated financial statements.
- **Extensions** — Excel synchronization, QuickBooks and e-commerce connectors, external API integration, custom fields, forms, saved reports, dashboards, approval rules and industry templates. Add compatibility tests before offering extensions.
- **People and automation** — employee records, attendance, leave, time entry and reviewed exception alerts. Explore opt-in assistance for forecasting, anomaly review and document extraction. Evaluate payroll by jurisdiction and any AI assistance separately. Preserve a human decision and the source transaction for financial actions.
