# Combined practice checks

Start a fresh practice workspace, open its books and create a fictional company. Sign in as owner and open Company setup. Choose only the workflows you want. All ten are included in the local source without user limits, feature payments or external activation.

| Workflow | What to check |
|---|---|
| CRM | [Move an opportunity into Sales](../README.md#try-crm-and-customer-support). Open its quote trace and find the opportunity code. |
| Receivables | With Sales enabled, post a direct invoice for $187.40 with zero tax and terms of zero. Confirm the open amount. Turn Sales off and confirm that statements remain readable and new receipts are unavailable. |
| Treasury | Before collecting the invoice, look for the amount in the first forecast week. Check that an internal bank transfer leaves company cash unchanged. The forecast also counts outstanding contract bills. |
| Contracts | Register a unit, create a service contract, bill a period and collect part. Check outstanding and deferred amounts separately. |
| Engineering | Open a change request, attach a document revision and review the planned bill of materials changes before implementing them. |
| Planning | Generate an item forecast. Confirm the planned order quantity before converting it to purchasing or production. |
| Quality | Inspect a lot, record a failed measurement and quarantine it. Confirm the held stock cannot be sold. |
| Shipping | Pack a dispatch and record delivery. Trace freight charges to their settlement before checking inventory value. |
| Expenses | Submit an expense, review and post it, then reconcile employee reimbursement and card settlement separately. |
| Consolidation | Create a second fictional company. Set currencies, exchange rates and group members. Confirm any elimination against both original records. |

## Automated checks

Run `node --test` from the extracted source. The test named **all ten extensions** works in one company with a second group member, checks the ledger and stock, then restores and compares records. Enable [People](../README.md#plan-shifts-and-leave) alongside the ten modules. The combined test also restores a scheduled employee, annual allowance and approved leave and a locked payroll snapshot alongside the shipment. The **calendar layout** tests cover the scheduling prototype and schemas 23, 24 and 25. The **isolated v22** tests cover each earlier branch. The **partial leave** test exercises payroll privacy, weekly overtime, separation and damaged data. The **2026 single** test covers the 50-state dataset. See [practice payroll](payroll.md) for the manual checks. Run `node capacity.mjs` for the separate standard local capacity exercise. These checks use fictional records and do not establish production capacity or compliance.

Use [the upgrade guide](recovery.md#upgrade-to-the-integrated-preview) for earlier copies. Do not share one live data directory between different builds.
