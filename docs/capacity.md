# Local capacity and accessibility checks

Use these results to decide what to test with your own **fictional** records. They describe one Windows computer with an AMD Ryzen 7 8700F, Node 26.13.1 and Chromium 159.0.8154.6. They establish neither a maximum size nor a user limit.

## What changed

freeRP totals stock movements, reservations and open purchase orders separately for each item. This prevents orders or reservations from multiplying stock totals when an item has many of each. The browser renders long lists 100 rows at a time. It keeps search results and CSV exports across all pages. The owner still loads all companies and history in the selected database. Browser memory, transfer size and report processing still grow with the business.

## One practice company

The exercise creates 1,000 items, 250 purchase orders with receipts, bills and payments, 2,000 cash sales, and 200 quotes that each progress through reservation, shipment, invoicing and collection. The resulting 5,000 events have 13,100 journal lines. The owner data before sign-in and transport metadata is 4,124,003 bytes as JSON. Expected results are 20,300 available units, $40,600 stock, $6,000 cash, zero unpaid customer and supplier balances, and equal debits and credits.

| Measured task | 0.11.0 | 0.12.0 |
|---|---:|---:|
| Read the same database and prepare JSON | 1,222 ms | 45 ms |
| Open Ledger | 2,565 ms | 101 ms |
| Open Warehouse | 667 ms | 100 ms |
| Open Sales | 430 ms | 100 ms |
| Open Inventory | 217 ms | 100 ms |
| Elements under the page body in Ledger | 209,698 | 1,837 |

Database timing is the median of five reads of the same restored database per version. Both versions produced identical JSON. The browser tests used the same backup restored into separate folders. Each time is the median of three visits in a signed-in browser at 1366 × 850, measured from selecting the navigation link through checking the result count and waiting two animation frames. These are local observations including test automation overhead. They exclude startup, sign-in and the initial data request.

## Repeat the checks

1. Run `node capacity.mjs` from the extracted application. It creates a temporary data folder, checks the figures above, saves a backup, restores it in a new folder, compares the restored data and removes its temporary files. The exercise groups fixture creation in one transaction. Its duration cannot predict individual posting speed.
2. For keyboard checks, run `node capacity.mjs --keep` instead. It prints a new temporary folder. On Windows use a fresh PowerShell window, set `$env:FREERP_HOME` to the printed folder, set `$env:PORT = "0"`, and run `node server.mjs`. Open the address shown and create a practice owner with that folder's setup code. Keep the folder private. Stop the server with Ctrl+C when done.
3. Use the sample company **Practice Parts**. In Inventory, change pages and open **S-1000** from page 10. Export the list. Expect 1,000 data rows plus a header.
4. In Ledger, use the page selector to reach page 131. Expect rows 13,001 through 13,100. Export all 13,100 journal lines. Search for **S-1000** and export again. Expect 10 lines, then clear the search.
5. In Sales, search for **S-0200**. The export includes five document lines and two cash sales. Clear the search. Open the document history and change its page. Changing the cash sales page should leave the history page alone.
6. At 390 pixels wide, use the keyboard to open Menu. Check that focus moves to Company, Escape returns to Menu, and selecting Ledger moves to its heading. Tab to the wide table and use the right arrow to see later columns. In Reports, change the grouping and edit text in the middle of a search without losing the cursor.

The checks used one desktop and a simulated narrow screen. A separate exercise used different staff profiles for purchasing, approval, receiving and selling. A production pilot still needs realistic record counts, write concurrency, the operator's hardware, actual assistive technology and independent review.
