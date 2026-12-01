# Centra roadmap

What a group finance system for AFH should be able to do, what Centra already does, and the
order to build the rest. Each item builds on records Centra already keeps, so it can be added
without re-entering data.

**Legend:** ✅ done · ▶ next (highest value, builds directly on what exists) · ◻ later

## Where Centra is today (0.11)

- ✅ Invoices with Ghana VAT, NHIL, GETFund and withholding; gap-free numbers per unit; PDF
- ✅ Receipts ledger: each payment with its date, method and reference; reversals kept with a reason
- ✅ Export to Excel (CSV) from every list and report
- ✅ Files on every record (R2): receipts, quotes, contracts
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
- ▶ **Payment links on invoices**: pay by MoMo or card through Paystack or Hubtel, with the payment recorded automatically.
- ▶ **Reminders and statements**: a statement per client, and polite reminders when an invoice is overdue (finance approves before anything goes to a client).
- ◻ **Credit notes**: reverse all or part of an issued invoice properly instead of voiding it.
- ◻ **Quotes**: a quote that turns into a proforma, then an invoice, keeping the link.
- ◻ **Recurring invoices**: retainers and subscriptions issued on a schedule.
- ◻ **Invoices in USD or other currencies**, with the Bank of Ghana rate on the invoice date and the cedi value for tax.

## 2. Paying (payables)

- ▶ **Supplier register**: suppliers with TIN, bank and MoMo details, reused on expenditure requests.
- ▶ **Withholding on payments**: withhold the right rate when paying a supplier and issue the WHT certificate.
- ◻ **Purchase orders** that become expenditure requests and then payments, with the three linked.
- ◻ **Petty cash and imprest**: float, top-ups, retirement of advances, and count reconciliation.
- ◻ **Staff advances**: track advances until they are retired with receipts.
- ◻ **Payment batches**: pay several approved requests in one bank or MoMo batch.

## 3. Cash and bank

- ▶ **Bank and MoMo accounts** per company, with balances.
- ▶ **Statement import and reconciliation**: import a bank or MoMo statement (CSV) and match lines to receipts and payments.
- ◻ **Cash position across the group**, and a **cash-flow forecast** from invoices due and spending already authorised.

## 4. Accounting

- ◻ **Chart of accounts** and **double-entry ledger**, posted automatically from invoices, receipts and payments.
- ◻ **Trial balance, profit and loss, balance sheet** per company and **consolidated for the group**, with intercompany transactions eliminated.
- ◻ **Period close**: lock a month so nothing in it can change.
- ◻ **Fixed asset register** with depreciation; accruals and prepayments.
- ◻ **Export to accounting software** (QuickBooks, Xero, Sage) for the auditors in the meantime.

## 5. Tax and compliance (Ghana)

- ▶ **VAT return worksheet**: VAT, NHIL and GETFund by month, ready to file on the GRA portal.
- ◻ **GRA E-VAT invoice certification** once GRA's integration is available to Centra.
- ◻ **WHT returns**, **PAYE and SSNIT** (through payroll, or an import from the payroll system).
- ◻ **Audit pack**: the audit trail, invoices and approvals for a period, exported in one go.

## 6. Budgets and planning

- ▶ **Budget lines on expenditure**: each request points to a budget line, and the line shows committed and spent against plan.
- ▶ **Monthly phasing** of budgets, and a warning (or, if chosen, a block) when a request would go over.
- ◻ **Cost centres and projects**, forecasts and what-if scenarios.

## 7. Controls and security

- ▶ **Approval rules by amount**: for example, over GHS 10,000 needs a director as well; over GHS 50,000 needs the group finance director.
- ▶ **Stand-in approvers** when someone is away.
- ▶ **Sessions you can see and end**, per person, from People and access.
- ◻ **Passkeys or an authenticator app** as a second factor beside the emailed code.
- ◻ **Segregation-of-duties report**: who can both raise and approve, by unit.
- ◻ **Scheduled backups** of the register to separate storage, and a tested restore.

## 8. Documents

- ✅ **Real attachments** (0.11): receipts, quotes and contracts uploaded to expenditure requests, invoices and invoice requests (Cloudflare R2). Types and sizes are checked; removed files are kept.
- ◻ **Send invoices from Centra** by email, with a record of when they were opened.
- ◻ **Receipt scanning** that fills in an expenditure request from a photo.

## 9. Working together

- ✅ Notifications, activity log, protection against two people overwriting each other
- ▶ **Daily digest email**: what is waiting for you, once a day, instead of one email per step.
- ▶ **Comments on a record**, with mentions that notify the person.
- ◻ **Reminders** when something has waited too long at one step.
- ◻ **"Someone else is editing this"** shown live.
- ◻ **Approvals on a phone**: the web app installable as an app, with approve and send-back from a notification.

## 10. Reporting

- ✅ **Export to Excel (CSV)** (0.11) from every list and report: invoices, payments, expenditure, tracker, insights, group, budget, people.
- ◻ **Scheduled reports by email**: weekly cash, monthly profit and loss, the board pack.
- ◻ **A board pack PDF** per company and for the group.

## Suggested order

1. ✅ Attachments, receipts ledger and Excel/CSV export (all done in 0.11).
2. Approval rules by amount, stand-in approvers, daily digest: control and less email.
3. Supplier register with withholding, then bank and MoMo reconciliation.
4. Payment links (Paystack or Hubtel) and client statements.
5. VAT return worksheet, budget lines on expenditure with monthly phasing.
6. The ledger and financial statements, then consolidation and period close.
