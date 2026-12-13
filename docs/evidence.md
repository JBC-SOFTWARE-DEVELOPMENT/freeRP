# Workflow evidence and release scope

Read the [21 design cases and their vendor sources](strengths.md) alongside this implementation record. The research question was what one person can verify from a transaction. The chosen slice follows stock into the books, then into a job or a counter sale.

## What runs in 0.1

| Cases | How to check | Boundary |
|---|---|---|
| S01–S03 | Open Brass coupling, order the suggested seven, receive three and reopen the receipt in Activity. On hand moves from three to six, four stay open and inventory increases by $24. | One item per order and a fixed USD cost. No warehouse routing. |
| S04–S05 | Try to bill seven units, or three at $10. The form shows the extra four units or $6 difference. Only the three received at $8 can post. | Deterministic checks. A rejected bill is never saved. No AI service. |
| S06 | Add an item with the API or the form. Both enforce the same validation. | Local API, one trusted operator. No seat fees or user directory. |
| S07–S08 | Enter a lot on each partial receipt. Choose a lot on issue or sale. The item's activity lists the receipt and uses of that lot. | One lot per posting. No serial numbers, split editor or automated recall. |
| S09–S12 | Give the order a project. The receipt form inherits it. Issue parts to a job and inspect the journal and project totals. | Material expense only. No reservations, work-in-progress accounting, labor or direct vendor-to-job delivery. |
| S13–S16 | In Reports, group accounts by person, department, project or company. Search and export the visible rows. | Text tags, shared chart, USD totals. No HR records, site master, two-way Excel sync, currency translation or account mapping. |
| S17–S18 | Research only. | No eliminations or parallel books. Combined totals can double-count internal business. |
| S19 | Switch between Atlas Supply and Open my books. The two databases are separate. | One sample distribution company. |
| S20–S21 | Research only. | No bulk imports or configurable field designer. |

## Evidence boundary

The supplied eight-page dossier is secondary research. Its cost charts, ratings, timelines and return estimates were excluded from the implementation criteria. Vendor documentation describes workflows. It does not establish internal algorithms, performance or the behavior of a particular installation. No vendor execution environments were supplied. No vendor code or assets are included.

REA CLI 6.5.0 ran bounded browser scenarios with temporary headless Chromium profiles on the public documentation URLs in the cases. The evidence IDs below identify the accessibility snapshots, including incomplete results. A loaded page alone does not establish the feature. General web research supplied additional documentation where the browser could only see a shell or access screen. S09 and S10 use linked Infor PDF manuals. S05 and S20 returned capture errors without an evidence ID. All browser runs reported that they terminated their owned process. The public source links are the reproducible references. Local evidence IDs are not public URLs.

| Case | REA observation | Evidence ID |
|---|---|---|
| S01 | Reorder point in the item setup manual | `ev_a754aed44a51949c9a777677a434b01a013cb70235eb318d0285006e459571ad` |
| S02 | Editions page returned 403 | `ev_84a0727eea8aafd86ac6722ef1af41f8fe48c718c72eb909301745ede21d3440` |
| S02 | Receipt page returned 403 | `ev_2d5348b697b9f7c11330a526e8a36c60b8efbe20f95ecb6d61a0e616775f0fff` |
| S03 | Goods receipt increased quantity and posted value changes in the documentation | `ev_cd495f3d84602887b348952fc7c33135f249bda1ddfa3c6f9cc6e6fe19164722` |
| S04 | Three-way matching section | `ev_a192a9ff6852d201fe518315c5efc7cc81309de5bfe0da40b3a17f5ffd96732e` |
| S06 | Stock item example with a versioned endpoint | `ev_4f714d11944a5794caef46fa8b6d019049b052a11d3d566f88689eba2af4f5ee` |
| S07 | Lot handling topic in navigation only | `ev_fed791e2d1461f7d3508f54dd16191043d8086a031ab63b9c8b9f97908a9c532` |
| S08 | Lot history and downstream tracking | `ev_01daa154528b0b31ef6f685ae0855c78ea9557f3a63d475bc5a0391473d493c8` |
| S11 | Direct materials at a service location | `ev_15788de40515c76f25a38b4326311a6ad060bda6eea6ae73f6b216da710f70d8` |
| S11 | API Explorer and OData services | `ev_ca1e7a182e939df39cd4fcbedb051f50204fdaf1f28cf4ba168b57909e389c88` |
| S12 | Verification screen only | `ev_45eeeaee950540a5a4fd2a5e21ce9da27e82332415b78c05921afcdde64cd9bd` |
| S13 | Access screen only | `ev_e66bfc7eb3ff00a76f4e9b4fededdc3c4c78292fe68471a0fbddc53996bd9581` |
| S14 | Worktags connected workers and financial transactions | `ev_481d34f5988c4b4e3ee574e854b20e647a9dc618070eca5d5b6f8ab57d617a65` |
| S15 | Export business data to Excel | `ev_e9ecdd46c77df51621c5ee62d8494a7aa7573a734d084012ec04cad38df4d7f5` |
| S16 | Consolidation and currency translation overview | `ev_d3d1d80d4d151aeabe9697740f324221e6679eefb86db6689babc0d527a7f130` |
| S17 | Automated elimination entries in documentation | `ev_8d6007269d3f37f294aad240e56c26a470a52a1ae9be8722a8347c272f510b10` |
| S18 | Leading and optional group ledgers | `ev_822afe9ef1c603b20d5bb04ca91a6bb220a20ce4da4d8facb0cc00d0d16f5702` |
| S19 | Access screen only | `ev_f18c442cfe5b00ed1e6b6f715cc845166ab54bacf1d55514565d305df52b4d06` |
| S21 | Fields page returned 403 | `ev_d8d355359c2dc5a294d524d1aedbfdc4ccf73d500405887be27e34b2a92603e1` |

## Local verification of 0.1

See [the release record](releases.md) for later checks, including permissions, backup drills and authenticated approvals.

- Five Node tests exercise posting, validation, isolation and HTTP conflict protection. Run `npm test`.
- Playwright Chromium exercised the sample purchase, partial receipt, price and quantity rejections, corrected bill, recorded payment, lot issue, cash sale, grouped report, CSV and JSON exports, and two empty-book companies. The 1440×940, 1024×768 and 390×844 inventory views had no page or table overflow. Expected HTTP 400 responses came from rejected invoices.
- After a restart REA clicked the sample coupling, opened its earlier receipt and waited for the journal. It observed the historical 3 → 6 quantity change, lot A1, a $24 Inventory debit and a $24 Received not billed credit. Evidence `ev_1aab2c7c980f9da3a87ab0c84f0ae11c475f5b65bfd9c9ecee1d4eafe6352aca`. This verifies the rendered history after subsequent activity. The ledger tests independently check stored figures.
- This is a local pilot with synthetic data. There has been no user acceptance, production accounting review, security audit or large-dataset test.
