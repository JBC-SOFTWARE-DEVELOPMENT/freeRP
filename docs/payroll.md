# Practice payroll · 2026 United States

Use fictional records. The owner can estimate a single employee's pay from a locked week or two-week period. All 50 states are available offline. This preview cannot run a live payroll. No pay, tax deposit, filing or ledger entry is created.

## Try a half day

1. [Set up People](../README.md#track-time-and-leave) in practice books. Give your employee a start date before January 5, 2026. A staff member can request full days or 2, 4 or 6 hours on one date. Choose January 5 in both fields, Half day and 08:00. This uses 0.5 of an eight-hour day. Full days keep the existing calendar-day convention.
2. Approve the request. The employee can submit time beginning at noon. Earlier time overlaps the request and is rejected. Only the covered interval counts toward scheduled time. Approve any worked time separately. For the pay example below use just the half-day request.
3. Under **Set leave allowance**, use increments of 0.25 for annual days and carryover. Choose **Monthly in quarter days** to round cumulative earned leave down to the nearest quarter. A fractional annual amount automatically uses this rounding when earned monthly. Existing whole-day plans retain whole-day rounding.

## Estimate a paycheck

1. [Lock January 5–11, 2026](../README.md#lock-a-payroll-period). The first date must be the first day of the company's workweek. A period covering exactly 7 or 14 days makes **Estimate wages** available in **Payroll period history** while People is enabled.
2. Choose the employee, Pennsylvania, a January 2026 payday on or after the 11th, $25 per hour, zero previous taxable wages and 240 paid leave minutes. Include a short reason. Leave the optional replacement empty. Save. Look for $100 gross and an estimated $89.21 after employee deductions. The example excludes local tax. A zero replacement deliberately replaces all modeled state deductions with zero.
3. Check each component, entry IDs, previous taxable wages, rates, date and workweek totals. The owner can save another estimate without replacing earlier ones. Reopening the time period marks its estimates historical. Correct the time, lock again and recalculate. Estimates are excluded from staff accounts, routine time CSVs and the default JSON export. Private JSON and backups contain sensitive records.
4. For a separate overtime example use 44 worked hours in week one, 8 in week two, 4 paid leave hours and $25 per hour. Expect $1,200 regular pay, $150 overtime and $100 leave. Time over 40 hours is calculated independently for each workweek. Leave does not earn overtime. Each component rounds to cents.

## End employment

In **People → Employees**, choose **End employment**. Complete open time, resolve later requests, cancel later planned shifts and check affected locks first. The last day is inclusive. The owner must reopen any lock ending on or after it before saving or undoing the change. Later shifts and work or leave entries are blocked. The last completed month determines monthly earnings. Upfront annual grants are not prorated. Later years receive no new grant or carryover.

The default preserves the balance for final pay review. Forfeit only after confirming the policy is permitted. That choice removes positive unused days after the last day and keeps the prior amount in **At exit**. A negative balance is never deducted from pay. Undo records a correction with a reason visible to the employee. Disable account access separately in Team. No payout, final paycheck deadline, severance rule or rehire workflow is automated.

## Calculation limits

- One hourly rate, one state of work and residence, standard single W-4 with no adjustments, 52 or 26 checks per year. All gross wages in the example share the same taxable base. Enter the same employer's earlier taxable wages for the calendar year before this check, excluding this check. This is a manual input because the previews do not issue payroll. Never sum repeated estimates as paid wages.
- Federal income uses [2026 IRS Publication 15-T](https://www.irs.gov/pub/irs-prior/p15t--2026.pdf), Worksheet 1A and the single standard schedule. Social Security, Medicare and Additional Medicare follow [2026 Publication 15](https://www.irs.gov/publications/p15). The weekly worked-time model follows the [Labor Department overtime overview](https://www.dol.gov/agencies/whd/overtime/). No state daily overtime, alternative schedules, salaried employees, multiple rates, tips, special deductions or minimum wage checks.
- State income is a planning approximation. Annualize pay, apply the dataset's single deduction and available phase-down, apply marginal rates, then divide by pay frequency. Tax-return brackets can differ from wage withholding tables. No state form elections, city or county taxes, reciprocity, special credits, supplemental pay or employer taxes. Some employee programs have optional or employer-specific rates. The owner can replace the entire estimated state and local amount with an independently calculated total, including employee programs. Record the source in the note.
- No DC or territories. Only 2026 paydays. The code does not check whether leave forfeiture, any overtime rule or a final payment date is lawful for a particular employer. Obtain independent jurisdiction review before real use.

## Data and licensing

The code is MIT licensed. The adapted data in `states2026.mjs` is distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). No endorsement is implied.

- Source [TaxMath](https://taxmath.org/data/), [income-tax.json version 10](https://taxmath.org/data/v10/income-tax.json). Selected 2026 US states, single-filer deductions and rates, compacted brackets and phase-down fields. The source labels 22 states provisional, flagged in the estimate. Top rates were compared against [TaxWren](https://taxwren.com/data). Matching top rates do not validate the withholding calculation. The [Illinois exemption](https://tax.illinois.gov/questionsandanswers/answer.851.html) drops to zero above the single-filer limit in the annual estimate.
- Source [StateLineCalc](https://statelinecalc.com/open-data/), [2026 employee contributions](https://statelinecalc.com/data/employee-payroll-withholding-by-state-2026.csv). Selected percentage and annual cap fields with Oregon's hourly assessment. Excludes optional Hawaii and New York disability withholding, New Mexico's quarterly fee and items excluded by the source. No program row means no modeled deduction. The following links come from the source dataset and have not all been independently verified.

- AK [AK Unemployment Insurance](https://labor.alaska.gov/estax/2026-experience-rates.html)
- CA [California State Disability Insurance](https://edd.ca.gov/en/payroll_taxes/rates_and_withholding/)
- CO [CO FAMLI](https://web.archive.org/web/20260118202513/https://famli.colorado.gov/employers)
- CT [CT Paid Leave](https://www.ctpaidleave.org/how-ct-paid-leave-works/contributions)
- DE [DE paid leave](https://delcode.delaware.gov/title19/c037/index.html)
- ME [Maine Paid Family & Medical Leave](https://www.maine.gov/paidleave/docs/2026/employers/WhatEmployersNeedtoKnowPremiumsandCountingEmployees.pdf)
- MA [MA paid family and medical leave](https://web.archive.org/web/20260916051521/https://www.mass.gov/info-details/paid-family-and-medical-leave-employer-contribution-rates-and-calculator)
- MN [MN paid leave](https://web.archive.org/web/20260731171530/https://pl.mn.gov/resources/calculators/premium-rate-and-contributions)
- NJ [NJ unemployment and workforce](https://www.nj.gov/labor/ea/employer-services/rate-info)
- NJ [NJ disability insurance](https://www.nj.gov/labor/ea/employer-services/rate-info)
- NJ [NJ family leave insurance](https://www.nj.gov/labor/ea/employer-services/rate-info)
- NY [New York Paid Family Leave](https://paidfamilyleave.ny.gov/2026)
- OR [OR statewide transit tax](https://www.oregon.gov/dor/programs/businesses/pages/statewide-transit-tax.aspx)
- OR [Paid Leave Oregon](https://paidleave.oregon.gov/resources/common-questions.html)
- OR [OR Workers' Benefit Fund](https://wcd.oregon.gov/laws/Documents/Proposed_rules_and_testimony/70-25053-EXHIBIT2-Director-testimony-WBF-assessment-2026.pdf)
- PA [PA Unemployment](https://www.pa.gov/agencies/dli/resources/for-employers-and-educators/how-to-file/uc-tax/employee-withholding)
- RI [RI TDI/TCI](https://web.archive.org/web/20260415040946/https://dlt.ri.gov/press-releases/2026-tax-rates-unemployment-insurance-and-temporary-disability-insurance)
- WA [Paid Family and Medical Leave (employee share)](https://esd.wa.gov/about-us/news-release/2025/paid-family-medical-leave-premium-rate-increases-113-2026)
- WA [WA Cares Fund (long-term care)](https://wacaresfund.wa.gov/employers)
