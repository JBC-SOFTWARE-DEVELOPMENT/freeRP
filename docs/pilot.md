# Rehearse a month in freeRP

Use fictional records. This practice run checks whether the same purchase, sale and return agree in stock, the customer account and the books. It also checks that the business can recover its records.

On Windows, open **Start freeRP.cmd** and choose **2** for a new practice workspace. Use the local address shown in that window. Check the **Practice workspace** banner and use the setup file from that copy. For recovery, choose **5** and then **P** to enter the backup path displayed by the practice workspace. Follow [the menu guide](recovery.md#use-the-start-menu). Skip the PowerShell commands if using the menu.

If you prefer to launch the practice server yourself, open PowerShell in the extracted freeRP folder and run the following. This creates a fresh data folder and leaves your usual one alone.

```powershell
$env:FREERP_HOME = Join-Path $HOME ("freeRP-practice-" + [guid]::NewGuid())
$env:PORT = "4320"
node server.mjs
```

For the PowerShell method, open [the practice server](http://127.0.0.1:4320/). This manually selected folder has no practice banner.

With either method, follow [owner setup](../README.md#create-your-owner-account). In the sample, select **Company → + New company** and name it **Practice shop**. Leave all workflows on. Use **January 10, 2025** for every posting date until the month closes. The form defaults to the current UTC date each time.

## Buy and pay

1. In **Statements → Opening balances**, debit Cash $1,000 and credit Opening equity $1,000. Use “Rehearsal” as the reason.
2. In **Inventory → New item**, add each item below. Use its name as the SKU, Supply as the supplier, zero opening units, minimum 1, target 5 and pack size 1.
3. Open each item and choose **Create order**. In **Purchasing**, receive the whole order in the default bin, then choose **Bill** on the order line. In **Supplier bills**, record only the partial payment shown.

| Item | Cost each | Selling price | Order and receive | Bill reference | Pay now | Still owed |
|---|---:|---:|---:|---|---:|---:|
| Bolt | $2 | $5 | 10 | Jan-Bolt | $12 | $8 |
| Cap | $3 | $8 | 5 | Jan-Cap | $5 | $10 |

## Ship twice and invoice once

1. Under **Warehouse → New bin**, add Side in Main. Move 8 bolts there from General. Give a reason. General now holds 2 bolts.
2. Choose **Sales → New quote**. Enter 4 bolts at $5 and use **Add item** for 2 caps at $8. Enter Buyer as the customer and 30 days for payment. The quote totals $36.
3. Choose **Reserve stock**. Check for 2 bolts from General, 2 from Side and 2 caps. Open the sales order for a picking list. Choose **Ship**, leave the bolts selected and enter zero for caps. Ship the 2 caps separately.
4. On the shipment of 4 bolts, choose **Invoice**, select the second shipment and use 10% as a fictional tax rate. The invoice should be $39.60. Record a $20 payment.
5. Choose **Return goods** and put 1 bolt back into General. Enter a reason. The credit should be $5.50, leaving **$14.10 due**. The company owns 7 bolts and 3 caps.

## Close January

Under **Statements**, choose January 2025. In **Reconcile bank**, match the opening balance, both supplier payments and the customer's payment against a $1,003 closing balance. Give the statement a reference. The difference should be zero.

| Where to look | Expected result |
|---|---|
| Profit and loss | $31 sales less $12 cost of goods sold gives $19 profit |
| Cash flow | $20 collected less $17 paid gives $3 from operations. Add $1,000 in opening entries for $1,003 closing cash |
| Who owes what | Customer owes $14.10. Supplier bills have $8 and $10 remaining |
| Balance sheet | $1,003 cash, $14.10 receivables and $23 inventory give $1,040.10 assets |
| Balance sheet | $18 payables, $3.10 tax, $1,000 opening equity and $19 earnings give $1,040.10 liabilities and equity |
| Warehouse | General holds 1 bolt and 3 caps. Side holds 6 bolts. No reservations remain |

Stop if a figure differs. Open **Trace** or the account's **View** button and check quantities, dates and related entries. Save the document number and expected and actual values. Correct the source with a linked entry and a reason.

Choose **Close period** through January 31, 2025. Back up through **Company setup**. Follow [verify and restore](recovery.md#check-a-backup-and-rehearse-recovery) with that backup and a new folder. Use the restored copy for the rest of the exercise.

## Check the recovered copy

Sign in to the restored copy and select **Practice shop** in the sample. Match all six rows above. Try recording the remaining $14.10 customer payment on January 31. The lock must refuse it. Record that payment and the remaining $18 of supplier payments on February 1. February should show a $3.90 net cash outflow, $999.10 closing cash and no open invoices or bills. January must be unchanged. The original practice folder should still show $14.10 due.

Developers can repeat the accounting and restore check with `node --test --test-name-pattern="pilot month" recovery.test.mjs`. This uses temporary databases and checks the original and restored copies independently.

## Before real use

This example covers one USD company on a trusted computer. A real pilot still needs approval, local tax review, a trained operator, tested hardware and a restore on a separate machine. Compare a full month against the existing system. Record differences by document, cause, correction and recheck. Have the business owner and bookkeeper review the statements and unresolved items before deciding whether to switch.
