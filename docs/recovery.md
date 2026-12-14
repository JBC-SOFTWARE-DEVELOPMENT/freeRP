# Back up and restore freeRP

Each backup contains **all companies in both databases**, including sample records. It lives in the `backups` folder inside your data folder. The default location is `.freerp` in your home directory. If you use `FREERP_HOME`, use the same setting for the server and backup commands.

## Use the start menu

On Windows, double-click **Start freeRP.cmd** in the extracted freeRP folder. On other systems use `node launcher.mjs`. Each run performs one task. You can press Enter at the main menu to exit. The menu uses the current computer account's file permissions. Use a trusted, private computer.

| Choose | What happens |
|---|---|
| 1 · Open freeRP | Opens the regular data folder printed above the menu. Stop the previous server first. |
| 2 · Start a practice workspace | Creates a separate empty set of books and a sample company. Set up an owner for this copy. Look for the practice banner. |
| 3 · Back up | Saves and verifies the regular folder. Copy the whole backup folder to private storage on another device. To back up a practice or recovered copy, use **Company setup → Back up now** inside that copy. |
| 4 · Check a backup | Choose a listed folder or type **P** and paste the full path to a trusted folder containing `manifest.json`. Check the creation time before deciding which backup to use. |
| 5 · Restore a backup | Choose the same folder. Check the path and type **YES** to create and open a verified copy. Press Enter to cancel. The original stays in place. |
| 6 · Reopen a copy | Choose the dated practice or recovered folder. Use its own login. Check for the banner before making changes. |

The menu keeps copies in a separate folder beside your regular data folder. Its default name is `.freerp-copies`. Copy names use UTC. They stay on disk until you remove them. Keep them private. Each copy opens on its own local address, which may change when reopened. Close old tabs and use the address shown in the new window.

### Common problems

- **No browser window** — Open the address shown in the startup window. If Node.js is missing or too old, install [Node.js](https://nodejs.org/) 24.2 or later and reopen the launcher.
- **Port already in use** — Check whether freeRP is already open. Use that window or stop it with Ctrl+C before starting the regular folder again. Leave unfamiliar processes alone.
- **Unexpected owner setup or missing companies** — Stop and check the data folder, copy banner and company menu. Switch between the sample and your books. On a restored copy, use the owner passphrase from the backup. Never create a new company to replace missing records until you have checked the folder.
- **Checksum mismatch or incomplete restore** — Keep the original untouched. Try another complete backup in a fresh copy. Compare the last transaction, balances, permissions and outstanding work before using the copy.
- **Need help** — Record the freeRP and Node versions, operating system, chosen step, expected result and error message. Use invented data to reproduce the issue. Remove names, paths and financial details from screenshots. Follow [private reporting guidance](../SECURITY.md) for security concerns.

## Make a backup

Sign in as owner and select **Company setup → Back up now**. Wait for the folder path to appear. You can also run this command in the freeRP project folder.

```sh
node recovery.mjs backup
```

You can leave freeRP running. Copy the **whole backup folder**, including `books.sqlite`, `sample.sqlite` and `manifest.json`, to private storage on a separate device. Each database is captured separately using the [Node SQLite backup API](https://nodejs.org/api/sqlite.html#sqlitebackupsourcedb-path-options). Stop the server and use the command if you need both copies to reflect the same moment.

On startup with existing data, freeRP also saves one backup per UTC day and a separate backup before a database upgrade. A new installation has nothing to back up until you create records. A continuously running server needs manual or scheduled backups. No backups are automatically deleted. Monitor free space. Backup folders contain unencrypted business data.

## Check a backup and rehearse recovery

These examples use PowerShell. Replace the sample folder name with your actual backup path. Choose a **new** destination folder whose parent already exists.

```powershell
$snapshot = "$HOME\.freerp\backups\2026-12-12-manual-ABC123"
$copy = "$HOME\freeRP-recovered"
node recovery.mjs verify "$snapshot"
node recovery.mjs restore "$snapshot" "$copy"
```

Proceed only after both commands succeed. The verification checks SHA-256 file hashes, SQLite integrity, required tables, foreign keys and balanced journal entries. Depending on the schema version, verification also checks inventory valuation, reservations, customer balances, supplier payments, manual journals, cash flow category links and bank reconciliation totals. Hashes help detect damaged copies. Only restore backups you trust. A JSON or CSV export cannot be restored with these commands.

Restore refuses to overwrite an existing folder. If recovery is interrupted, keep the incomplete folder closed and retry with a new name. If a file is missing or validation fails, try another complete backup.

To open the recovered copy, use a new PowerShell window in the project folder. Leave the original data untouched.

```powershell
$env:FREERP_HOME = "$HOME\freeRP-recovered"
$env:PORT = "4321"
node server.mjs
```

Open [the recovered copy](http://127.0.0.1:4321/). Backups from 0.7 include account names, salted passphrase hashes, permissions, approvals and assignments. The verifier checks account structure and approved amounts against posted events. Sessions and one-time setup files are excluded. Sign in with the owner passphrase valid at backup time. An older backup can restore previously disabled users or replaced passphrases. Check **Team** and disable or reset affected staff before allowing access. For copies without an owner, use the [first-run steps](../README.md#create-your-owner-account) with the new copy's data folder.

Select the same company and compare item counts, open orders, bills and ledger balances with your records. Check the last recorded transaction, approval history and pending tasks. For 0.8 and later, check open requisitions and selected supplier offers. Verification checks the saved award against the invitation, dates, quantities and prices. For 0.10 and later, check the locations on picking lists and the total due on each combined invoice. Verification checks sales document membership and reservation quantities. For 0.14 and later, check bills of materials, open work orders and Work in progress balances. Verification checks BOM components, circular reference absence, due dates, applied labor and overhead, reversal consistency and WIP journal totals. For 0.15 and later, also check work stations and work order schedule revisions in `workStations` and `workPlans`. For 0.16 and later, check PO revision history (`Rev 0` baseline), supplier confirmations, alternating hold/release logs and blanket agreement balances (`poRevisions`, `poConfirmations`, `poHolds`, `blankets`). For 0.17 and later, check active jobs, tasks, labor/expense entries, job-linked material issues and open `Job receivables` (`jobs`, `jobTasks`, `jobEntries`, `jobMaterials`, `jobInvoices`, `accounts.jobRole`). For 0.18 and later, check bin roles, stock quarantine hold sequences, lot expiration dates and cycle count sheets (`bins.kind`, `stockHolds`, `lotMeta`, `cycleCounts`, `cycleCountLines`). For 0.19 and later, check customer credit limits, sales order hold logs, customer/tier price lists and return authorizations (`customerCredit`, `salesHolds`, `priceLists`, `rmas`, `rmaLines`). For 0.20 and later, check fixed asset registers, monthly depreciation logs, disposal entries, recurring templates and protected `accounts.assetRole` control balances (`fixedAssets`, `assetDepreciations`, `recurringTemplates`, `recurringRuns`). Follow the [practice month](pilot.md) for a worked example. Any activity after the backup may need to be reentered. Stop the test server with Ctrl+C and close that PowerShell window.

For 0.21 and later, check **Maintenance** in companies with service history. Compare the next due dates, downtime, paid visits and reversals with the original. Verification checks links to the equipment, service sequence, due dates, payment lines and reversal amounts. It also compares disposal dates and proceeds with the asset journals.

For 0.22 and later, check **Supplier bills** for non-PO expense vouchers, payment hold logs, vendor credit memos and batch payment runs (`apVouchers`, `apVoucherLines`, `apHolds`, `apCredits`, `paymentRuns`, `paymentRunLines`). Verification checks voucher line totals, hold sequences, credit/run journal links and total `Accounts payable` reconciliation across PO bills and expense vouchers.

From 0.23 onward, compare the employee list, open shifts, pending leave and approved monthly minutes in the recovered books. Verify using a fictional staff sign-in that only its own profile and entries are visible. Verification checks the employee and company links, attendance intervals, overlaps and review history. Backups contain private staff records even when People is off.

To keep using the restored data, stop the old server and set `FREERP_HOME` to the verified copy whenever you start freeRP. Keep the original folder until you have reconciled the records. Never start the server directly from a backup folder.

## Upgrade to the integrated preview

1. Stop the older server. Keep its application and original data folder. Use the older application to back up and verify both databases. Restore into a **new folder** using the integrated launcher. Reopen the restored copy first. Use fictional records during preview testing.
2. The combined application upgrades schema 21 or earlier and recognizes each of the ten separate schema 22 development layouts. It verifies the existing module and adds the missing ones within each database transaction. It also accepts the separate schema 22 scheduling prototype and the schema 23 combined preview. Schema 26 also upgrades schemas 24 and 25. Pre-25 grants remain annual with zero carryover. Schema 25 plans and locks retain their existing settings. Earlier entries remain whole days. No employee is automatically terminated. Compare shifts, reviews, policy history and leave totals as of the same date. When restoring schema 25 or later, check saved payroll files and reopening reasons against the originals. Schema 26 checks employment history and recomputes private wage estimates using their linked periods. Keep the matching build and tax data with backups. Keep these private. The books and sample files upgrade separately. Keep the paired backup if either step fails.
3. A partial or ambiguous layout or a custom account matching a newly reserved name requires review. Leave the original untouched. Do not change the version number or drop tables manually. The upgrade keeps each folder independent. It does not combine company data from multiple folders.
4. Compare signed history, stock, open balances, account totals and the original module's records. Back up and restore the upgraded copy again. Reopen earlier backups with their matching version when rolling back. Earlier releases cannot read version 26.
