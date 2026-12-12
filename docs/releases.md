# Local preview releases

## 0.2.0 · Corrections and recovery

Open an entry to cancel the remaining order quantity, reverse an error or return eligible units. The original entry, explanation and accounting effects remain linked. Choose workflows by company. Use Company setup to save a local snapshot. [Backup and restore instructions](recovery.md) describe the upgrade from 0.1.

Verified with 14 automated tests and a disposable upgrade from the original archive. In Chromium, disabled and restored a workflow, saved a backup, cancelled open units, reversed a payment, bill and job issue, and recorded supplier and customer returns. The earlier purchase and sale tests also passed. A first REA run submitted the cancellation but encountered an ambiguous selector on readback. Evidence `ev_13d288e586bd0d7b35b84843fca22a0e60601652f782bffa0a39cf6fce30a2ef`. A separate fresh REA browser reopened order 1 and observed 20 cancelled, zero open, no journal posting and the linked reason. Evidence `ev_536621c6b851c285fceb56ff523b78e08894ebca5b4661c26c48fc1b1a259fac`. Both temporary processes terminated.

Corrections retain original dimensions. A person tag is not a verified operator identity. Use only fictional data on a trusted machine. The automated workflow definition is included for review. No hosted workflow or public distribution has been run.

## 0.1.0 · Original pilot

[Initial research and verification](evidence.md). One operator, local SQLite, single-item purchase orders, matching, cash sales, job material issues and journal reports.
