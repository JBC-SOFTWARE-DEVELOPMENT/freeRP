# What freeRP takes from other ERPs

Start with a single question a buyer can answer in freeRP. **What changed when those three parts arrived?** The receiving record should explain the stock count, the outstanding order, the amount eligible for payment and the balances in finance. A buyer, stock clerk and accountant should each be able to trace their answer to the same event.

## How to read the evidence

The reference is *ERP Ecosystem Research and Build Plan*, v2, December 2026. Its ten comparison rows group several products together. Pages 1–4 identify strengths and pages 6–8 expand on Acumatica and NetSuite. Page 5 proposes interviews. No interview results are assumed.

The first column links to vendor descriptions of observable behavior. Page numbers refer to the dossier. JD Edwards and X3 have no separate strength in its matrix, so their examples come directly from vendor manuals. QuickBooks Online is included as a migration starting point. The last two columns are original freeRP design proposals and acceptance examples. They do not certify implemented features. No vendor binaries, sessions or traffic captures were available for independent runtime testing.

## Buy, receive and pay

| Documented strength | Proposed freeRP behavior | Acceptance example |
|---|---|---|
| S01 [Oracle JD Edwards EnterpriseOne](https://docs.oracle.com/cd/E16582_01/doc.91/e15119/enter_item_info.htm) · reorder points, p. 2 | Compare on-hand plus open orders with the minimum. Propose enough to reach the target when short. | With 3 in stock, minimum 5 and target 10, suggest 7. Ordering 7 removes the suggestion. Receiving 3 leaves 6 in stock and 4 open. |
| S02 [Odoo Community](https://www.odoo.com/page/editions) · modular core and [direct receipts](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/inventory/shipping_receiving/daily_operations/receipts_delivery_one_step.html), p. 2 | Use the purchase line's item in the stock movement. | Receiving 3 updates the existing item once. Purchasing and inventory show the same receipt. |
| S03 [SAP S/4HANA](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/c7894a248ca14f74aca67f97528e5ad7/25e7bf532e64b44ce10000000a174cb4.html) · linked stock and value postings, p. 2 | Post a valued receipt and its financial effect together. | Three units at $8 add $24 in inventory value. If posting fails, quantity and value both stay unchanged. |
| S04 [Oracle Fusion Cloud Procurement](https://docs.oracle.com/en/cloud/saas/procurement/26b/oapro/match-approval-level-options.html) · three-way matching, pp. 2, 4 | Compare the invoice against the order and receipts before approving payment. | For 7 ordered and 3 received, an invoice for 7 at zero tolerance flags 4 units for review. |
| S05 [Intuit Enterprise Suite](https://quickbooks.intuit.com/learn-support/en-us/help-article/budget-planning/monitor-project-goal-profitability-intuit-suite/L9xc4dtx5_US_en_US) · evidence behind warnings, pp. 2, 4 | Show the figures behind an exception and leave the decision to a person. | A $10 bill price against $8 ordered for 3 units explains the $6 difference and links to the order. |
| S06 [Acumatica](https://beacon.acumatica.com/r/Integration-Development-Guide/REST-API-Examples/Basic-Requests/Create-a-Record) · versioned integration endpoints and broad access, pp. 3, 6–7 | Let the warehouse register an item through a documented API with the same validation as the form. Keep features available without seat charges. | An item created through the API is visible in the browser. Reusing its SKU cannot create a second item. |

## Follow parts into work

| Documented strength | Proposed freeRP behavior | Acceptance example |
|---|---|---|
| S07 [Infor CloudSuite M3](https://docs.infor.com/m3udi/2026.10/en-us/m3beud/scexechs/ttq1567529220323.html) · receiving by lot, p. 2 | Split a shipment into identified lots at receipt. | Lots of 2 and 1 reconcile to a receipt of 3. A total of 4 fails. |
| S08 [Sage X3](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/CONSSTK.htm) · lot history, p. 2 | Follow a lot back to the vendor and forward to the jobs that used it. | A recall of lot A lists its receipt and affected jobs, excluding jobs that only used lot B. |
| S09 [Infor LN](https://docs.infor.com/ln/10.4/en-us/lnolh/docs/ln_10.4_crossppegug__en-us.pdf#page=9) · project allocation, p. 2 | Carry a project reference from demand through purchasing and issue. | Parts reserved for job A remain identifiable after a partial receipt. |
| S10 [Infor SyteLine](https://docs.infor.com/csi/9.01.x/en-us/useradminlist/csbi_9.01.x_financials_user_op_sl_en-us_50331.pdf#page=259) · production costing, p. 2 | Transfer issued material value to work in progress. | Issuing two $8 parts moves $16 from inventory to the job before overhead. |
| S11 [IFS Cloud](https://docs.ifs.com/ifsclouddocs/26r2/MobileWorkOrder/AboutDirectMaterialSourcing.htm) · service materials and [REST APIs](https://docs.ifs.com/techdocs/25R2/040_tailoring/300_extensibility/020_api_explorer/), p. 3 | Record parts delivered to a service job against that job through the same API the browser uses. | A direct delivery appears on the job and leaves warehouse stock unchanged. |
| S12 [Epicor Kinetic](https://www.epicor.com/en/products/enterprise-resource-planning-erp/kinetic/production-management) · shop-floor costing, p. 3 | Combine actual labor and material entries on one job. | $16 materials and $30 labor yield $46 direct cost, with both entries available for inspection. |

## Report and reconcile

| Documented strength | Proposed freeRP behavior | Acceptance example |
|---|---|---|
| S13 [Sage Intacct](https://www.sage.com/en-us/sage-business-cloud/intacct/product-capabilities/extended-capabilities/financial-reporting/multi-dimensional-system/) · dimensions, pp. 2–3 | Tag entries with department, site or project and group one account by those tags. | $8 at site A and $16 at site B reconcile to $24 in the same account. |
| S14 [Workday HCM and Financial Management](https://doc.workday.com/workday-education/en-us/course-manuals/financial-management-for-administrators/organizations-and-worktags.html) · shared organization data, pp. 2–3 | Capture the responsible worker and cost center on a business event. | A transfer to another team leaves historical cost allocations intact. |
| S15 [Microsoft Dynamics 365 Business Central](https://learn.microsoft.com/en-us/dynamics365/business-central/about-export-data) · spreadsheet export, pp. 2–3 | Export the user's filtered report in spreadsheet-readable form. | A file for site B contains only its rows and sums to $16. |
| S16 [Microsoft Dynamics 365 Finance](https://learn.microsoft.com/en-us/dynamics365/finance/general-ledger/financial-consolidations-currency-translation) · group reporting, p. 2 | Map different company account codes to one reporting line before aggregation. | Two USD companies with $24 and $10 external balances report $34 together. Each keeps its own account code. |
| S17 [Oracle NetSuite OneWorld](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N268759.html) · eliminations, pp. 6–7 | Match internal activity and eliminate it only in the group view. | A $40 internal service sale and matching expense disappear together from group results. The subsidiaries retain both records. |
| S18 [SAP S/4HANA Cloud](https://help.sap.com/docs/SAP_S4HANA_CLOUD/60a09f68f2444ceca31dcac2e7017945/50f1192d60274ed29eb0985bf46086df.html) · parallel ledgers, p. 2 | Assign adjustments to the relevant accounting basis. | A local adjustment changes the local report while the group ledger stays unchanged. |

## Start small and adapt

| Documented strength | Proposed freeRP behavior | Acceptance example |
|---|---|---|
| S19 [NetSuite SuiteSuccess](https://www.netsuite.com/portal/products/suitesuccess.shtml) · industry defaults, pp. 4, 6–8 | Offer a distribution example with a buyer's queue and linked sample records isolated from live records. | A new user can try receiving without populating the real company's books. |
| S20 [QuickBooks Online](https://quickbooks.intuit.com/learn-support/en-us/help-article/list-management/import-products-services-quickbooks-online/L4o3mXx2u_US_en_US) · spreadsheet item setup, pp. 2, 4 | Map incoming columns, preview rows and validate before import. | A repeated SKU is highlighted before the user commits the batch. |
| S21 [Odoo Enterprise Studio](https://www.odoo.com/documentation/19.0/applications/studio/fields.html) · configurable forms, pp. 2–3 | Add a typed field to the receiving form independently of posting rules. | A shelf label survives reopening the receipt and has no effect on valuation. |
