# Centra roadmap

What a group finance system for AFH should be able to do, what Centra already does, and the
order to build the rest. Each item builds on records Centra already keeps, so it can be added
without re-entering data.

**Legend:** ✅ done · ▶ next (highest value, builds directly on what exists) · ◻ later

> **Centra 1.0 is a Finance, HR and Procurement suite.** The plan, release by release
> (0.16 foundations, 0.17 HR, 0.18 Procurement, then 1.0), is in [V1-PLAN.md](V1-PLAN.md).

## Where Centra is today (0.15)

- ✅ Invoices with Ghana VAT, NHIL, GETFund and withholding; gap-free numbers per unit; PDF
- ✅ Receipts ledger: each payment with its date, method and reference; reversals kept with a reason
- ✅ Export to Excel (CSV) from every list and report
- ✅ Files on every record (R2): receipts, quotes, contracts
- ✅ Approval rules by amount, stand-ins while someone is away, a daily digest email
- ✅ Suppliers with withholding at payment and WHT certificates; bank and MoMo accounts with statement import and reconciliation
- ✅ Payment links (Paystack: mobile money and card) and client statements
- ✅ VAT return worksheet; budgets phased by month, with each request against a budget line
- ✅ Books: ledger posted from the register, profit and loss, balance sheet, trial balance, the group consolidated, journals and closed months
- ✅ Expenditure requests with endorsement, operational review, verification, authorisation, payment, reconciliation
- ✅ Invoice requests from staff, answered by finance with a proforma or an invoice
- ✅ Group tree (holding → subsidiaries → components), roles that cover a unit and everything beneath it
- ✅ People and access: names, job titles, roles per unit, switching people off
- ✅ Tracker (what needs me, what I raised, everything), notifications in the app and by email, activity log
- ✅ Insights: receivables ageing, overdue invoices, debtors, monthly trend, spend by type, tax position, per-unit view
- ✅ Annual budgets with actuals; display in USD, EUR or GBP at the Bank of Ghana rate
- ✅ Desktop app for Windows, macOS and Linux, and the web app at centra.gileara.org

## 1. Getting paid (receivables)

- ✅ **Receipts ledger** (0.11): each payment recorded with its date, amount, method (bank, MoMo, cash, cheque, card) and reference, instead of one "amount received" figure. Reaching the total marks the invoice paid; a mistake is reversed with a reason, never deleted.
- ✅ **Payment links on invoices** (0.12): the client pays by MoMo or card through Paystack and the payment is recorded on the invoice by itself. Each company can have its own Paystack account.
- ✅ **Client statements** (0.12): balances by client and a statement for any period, with ageing, as a PDF.
- ✅ **Reminders** (0.13): overdue invoices to chase, and a polite reminder with the payment link that finance reads and sends.
- ✅ **Credit notes** (0.14): all or part of an issued invoice taken back with its own number, refunds recorded, tax off the VAT return.
- ✅ **Quotes** (0.15): sent with a number, accepted or declined, and made into a linked invoice.
- ✅ **Recurring invoices** (0.14): monthly, quarterly or yearly, as drafts or issued automatically.
- ◻ **Invoices in USD or other currencies**, with the Bank of Ghana rate on the invoice date and the cedi value for tax.

## 2. Paying (payables)

- ✅ **Supplier register** (0.12): suppliers with TIN, bank and MoMo details on each company, picked on expenditure requests.
- ✅ **Withholding on payments** (0.12): finance picks the rate when paying; a monthly register for the GRA and a certificate PDF per payment.
- ✅ **Purchase orders** (0.15): approved by someone else, received, and paid through a linked request.
- ✅ **Petty cash and imprest** (0.15): float, custodian, top-ups to the float, counts posted to the books.
- ✅ **Staff advances** (0.13): tracked until retired with receipts or cash returned, and posted to the books.
- ✅ **Payment batches** (0.14): one bank or MoMo upload file for several authorised requests, with withholding, marked paid together.

## 3. Cash and bank

- ✅ **Bank and MoMo accounts** (0.12) per company, with balances.
- ✅ **Statement import and reconciliation** (0.12): import a bank or MoMo statement (CSV), match lines to receipts and payments (the obvious ones by themselves), and mark the rest.
- ✅ **Cash position across the group** and a **13-week cash-flow forecast** (0.13) from invoices due, spending authorised and taxes owed.

## 4. Accounting

- ✅ **Chart of accounts** and **double-entry ledger** (0.12), posted from invoices, receipts, paid requests, VAT payments and bank lines, with manual journals.
- ✅ **Trial balance, profit and loss, balance sheet** (0.12) per company and **consolidated for the group**, with sales between group companies (matched by TIN) eliminated.
- ✅ **Period close** (0.12): a closed month cannot change; only an admin reopens it, with a reason.
- ✅ **Fixed asset register** (0.13) with monthly straight-line depreciation and disposals, posted as journals.
- ✅ **Accruals and prepayments** (0.14): accruals reverse on the 1st; prepayments release month by month.
- ✅ **Export to accounting software** (0.15): Xero, QuickBooks Online and Sage 50 journal imports, plain CSV and the chart.

## 5. Tax and compliance (Ghana)

- ✅ **VAT return worksheet** (0.12): VAT, NHIL and GETFund by month less input VAT, ready to file on the GRA portal.
- ◻ **GRA E-VAT invoice certification** once GRA's integration is available to Centra.
- ✅ **WHT return** (0.14): withheld by rate, the schedule of payees, and payments to the GRA posted to the books.
- ✅ **PAYE and SSNIT** (0.15): imported from the payroll system, posted, with the returns and payments.
- ✅ **Audit pack** (0.13): a period's invoices, payments, approvals, journals, ledger, bank lines, file fingerprints and activity log in one ZIP.

## 6. Budgets and planning

- ✅ **Budget lines on expenditure** (0.12): each request names a budget line, and the line shows requested, committed and spent against plan.
- ✅ **Monthly phasing** (0.12) of budgets, and a warning (or, if chosen, a block) when a request would go over its budget to date.
- ✅ **Cost centres and projects** (0.13), with budget, income, spend and margin.
- ✅ **What-if scenarios** on the cash forecast (0.14): late payers, new spending or income, saved.

## 7. Controls and security

- ✅ **Approval rules by amount** (0.12): for example, over GHS 10,000 needs a director's sign-off before authorisation.
- ✅ **Stand-in approvers** (0.12) when someone is away.
- ✅ **Sessions you can see and end** (0.13), from Profile, and for others from People and access.
- ✅ **An authenticator app** as a second factor beside the emailed code (0.14).
- ◻ **Passkeys**, once the desktop app's window supports them on every platform.
- ✅ **Segregation-of-duties report** (0.14): who can raise and also approve or pay, by unit, and where one person did.
- ✅ **Scheduled backups** (0.15): nightly, kept 35 days, with a restore script tested on every build.

## 8. Documents

- ✅ **Real attachments** (0.11): receipts, quotes and contracts uploaded to expenditure requests, invoices and invoice requests (Cloudflare R2). Types and sizes are checked; removed files are kept.
- ✅ **Send invoices from Centra** (0.13) by email with the PDF, replies to the company, and when they were opened.
- ◻ **Receipt scanning** that fills in an expenditure request from a photo.

## 9. Working together

- ✅ Notifications, activity log, protection against two people overwriting each other
- ✅ **Daily digest email** (0.12): one email a day at 6:00 instead of one per notice, for those who choose it.
- ✅ **Comments on a record** (0.13), with mentions that notify the person.
- ✅ **Reminders** when something has waited too long at one step (0.14), and the admins told when it is stuck.
- ✅ **"Someone else is editing this"** (0.15) on invoices, requests, quotes and orders.
- ✅ **Approvals on a phone** (0.15): endorse, verify or send back from the notifications list.
- ◻ **Notifications on the lock screen** (web push), once push keys are set up.

## 10. Reporting

- ✅ **Export to Excel (CSV)** (0.11) from every list and report: invoices, payments, expenditure, tracker, insights, group, budget, people.
- ✅ **Scheduled reports by email** (0.14): weekly cash, monthly profit and loss, the board pack, each with a PDF.
- ✅ **A board pack PDF** (0.13) per company and for the group.

## Suggested order

1. ✅ Attachments, receipts ledger and Excel/CSV export (0.11).
2. ✅ Approval rules by amount, stand-in approvers, daily digest (0.12).
3. ✅ Supplier register with withholding, then bank and MoMo reconciliation (0.12).
4. ✅ Payment links (Paystack) and client statements (0.12).
5. ✅ VAT return worksheet, budget lines on expenditure with monthly phasing (0.12).
6. ✅ The ledger and financial statements, consolidation and period close (0.12).

Next: see [V1-PLAN.md](V1-PLAN.md). 0.16 brings multi-currency, receipt reading (Workers AI), lock-screen notifications, passkeys and the suite's shared core; then HR (0.17) and Procurement (0.18). GRA E-VAT is outside 1.0, waiting on GRA.
