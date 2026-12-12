# Local preview releases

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
