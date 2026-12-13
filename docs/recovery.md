# Back up and restore freeRP

Each backup contains **all companies in both databases**, including sample records. It lives in the `backups` folder inside your data folder. The default location is `.freerp` in your home directory. If you use `FREERP_HOME`, use the same setting for the server and backup commands.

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

Proceed only after both commands succeed. The verification checks SHA-256 file hashes, SQLite integrity, required tables, foreign keys and balanced journal entries. Depending on the schema version, verification also checks inventory valuation, reservations, customer balances, supplier payments, manual journals and bank reconciliation totals. Hashes help detect damaged copies. Only restore backups you trust. A JSON or CSV export cannot be restored with these commands.

Restore refuses to overwrite an existing folder. If recovery is interrupted, keep the incomplete folder closed and retry with a new name. If a file is missing or validation fails, try another complete backup.

To open the recovered copy, use a new PowerShell window in the project folder. Leave the original data untouched.

```powershell
$env:FREERP_HOME = "$HOME\freeRP-recovered"
$env:PORT = "4321"
node server.mjs
```

Open [the recovered copy](http://127.0.0.1:4321/). Backups from 0.7 include account names, salted passphrase hashes, permissions, approvals and assignments. The verifier checks account structure and approved amounts against posted events. Sessions and one-time setup files are excluded. Sign in with the owner passphrase valid at backup time. An older backup can restore previously disabled users or replaced passphrases. Check **Team** and disable or reset affected staff before allowing access. For copies without an owner, use the [first-run steps](../README.md#create-your-owner-account) with the new copy's data folder.

Select the same company and compare item counts, open orders, bills and ledger balances with your records. Check the last recorded transaction, approval history and pending tasks. For 0.8 and later, check open requisitions and selected supplier offers. Verification checks the saved award against the invitation, dates, quantities and prices. For 0.10 and later, check the locations on picking lists and the total due on each combined invoice. Verification checks sales document membership and reservation quantities. Follow the [practice month](pilot.md) for a worked example. Any activity after the backup may need to be reentered. Stop the test server with Ctrl+C and close that PowerShell window.

To keep using the restored data, stop the old server and set `FREERP_HOME` to the verified copy whenever you start freeRP. Keep the original folder until you have reconciled the records. Never start the server directly from a backup folder.
