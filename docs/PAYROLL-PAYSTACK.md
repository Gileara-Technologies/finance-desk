# Payroll payouts through Paystack (design)

Status: built 2026-12-17 on branch claude/round-three-fixes (server, screens, demo seeder, tests). Not yet deployed to the sandbox. Test mode only: the sandbox holds a Paystack test key and nothing here sends real money.

## What exists today

- Centra already works out the payroll itself: `workOut` in `hr/pay.ts` reads pay, unpaid leave, PAYE bands and SSNIT, and HR saves the result as a draft (`payroll_drafts`).
- The "import" step is a leftover from when an outside payroll system made the figures. Today HR downloads Centra's own CSV and Finance uploads it back (`payroll.ts`). That round trip is removed.
- Posting the month writes the books: gross, employer SSNIT, PAYE payable, SSNIT payable, net salaries payable.
- Paying is recorded by hand: `recordPayrollPayment` takes a date, amount and a reference typed by the person. The money moves outside Centra.

## What changes

Centra sends the net pay itself through Paystack Transfers, and records each payment from Paystack's own result instead of a typed reference. PAYE and SSNIT stay manual, since those go to GRA and SSNIT, not to staff.

## The flow

1. **Draft.** HR prepares the month in Centra (unchanged).
2. **Post.** Finance posts the prepared draft straight to the books, with no file to download or upload. The same checks and the same journal as today, built from the draft's lines. The CSV import stays only as a fallback for a company that still uses an outside payroll system. The net salaries payable obligation then gets a "Pay through Paystack" action.
3. **Pay run.** Creating a pay run copies each employee with net pay above zero, with their payout account and amount. Amounts are frozen at that moment.
4. **HR approval.** An HR officer checks the list and approves.
5. **Finance approval.** A finance approver (a different person from the HR approver) approves. Only now can money move.
6. **Send.** Either way, chosen when sending:
   - **One batch:** Paystack `POST /transfer/bulk`, 100 transfers per call, split automatically above that.
   - **One by one:** `POST /transfer` per person, so a single person can be sent, retried or held on their own.
7. **Result.** Paystack's webhook (`transfer.success`, `transfer.failed`, `transfer.reversed`) updates each line. A success posts Dr Net salaries payable, Cr Cash and bank for that line and records it as a payment. A failure leaves the line open for retry with a reason shown.

## Rules

- No money moves before both approvals. Editing a run after approval voids both approvals.
- The two approvers cannot be the same person, and the person who imported the payroll cannot give the finance approval.
- Each line has an idempotent Paystack `reference` (`run id + employee`), so a retry never pays twice.
- A run can be cancelled before sending. After sending, only lines still pending can be stopped.
- Payout accounts are private: mobile money number or bank account, visible only to HR officers and finance approvers of that company, never in lists or exports of staff.
- Each company uses its own Paystack key (`PAYSTACK_SECRET_KEY_<COMPANY ID>`). A run for company A can never use company B's key or see company B's staff.

## Funding

Transfers are paid out of the company's Paystack balance. Before a run is approved and again before it is sent, Centra reads that balance (`GET /balance`) and shows "Balance GHS x, run needs GHS y". A run that the balance cannot cover cannot be sent, and the screen says how much to top up. In test mode the balance is Paystack's test balance.

## Transaction splits and subaccounts

Paystack's splits and subaccounts divide money **coming in** (a customer pays an invoice and Paystack shares it between accounts). They do not pay staff, so payroll does not use them. Payroll uses Transfers and the company's own key.

One effect to respect: money that settles straight to a subaccount's bank never lands in the balance that Transfers draw from. If a company is later moved onto a subaccount, its payroll needs a funding step (top up the balance, or keep that company on its own key). Subaccounts are a possible later use for group collections and are not part of this build.

## Payout accounts

- Ghana mobile money (MTN, Telecel, AirtelTigo) or bank (GhIPSS).
- Created with Paystack `POST /transferrecipient`, and the returned `recipient_code` is stored. The account holder name Paystack resolves is shown to HR before approval, to catch wrong numbers.
- Entered by HR for the person, or by the person on their own profile and confirmed by HR.

## Data

New migration (next number after `0064`):

- `payout_accounts`: employee, kind (momo or bank), network or bank code, number, resolved name, `recipient_code`, confirmed_by.
- `pay_runs`: company, month, status, approvals (who, when), mode (batch or single), created_by.
- `pay_run_lines`: run, employee, amount in pesewas, `reference`, Paystack `transfer_code`, status, failure reason.

## Screens

- Finance, Payroll, month view: "Pay through Paystack" under net salaries.
- Pay run page: list of lines with account name and status, two approval buttons, a send mode choice, and live line status.
- Profile and HR person page: payout account.

## Demo on the sandbox

- Uses new fake staff made for the demo (names, pay and payout accounts all invented), in their own demo company so no real company's data is touched.
- Uses the Paystack test key only. Test webhooks go to the sandbox webhook URL.

### Demo walkthrough (sandbox, Paystack test mode)

1. Choose three people you control: two finance people and one HR person. Run, from the repo root:
   `node scripts/payroll-demo.mjs --finance a.name@gmail.com b.name@gmail.com --hr c.name@gmail.com`
   It makes "Demo Payroll Limited", five invented staff, and a payroll HR has already prepared for last month. Running it again resets the demo.
2. In the Paystack test dashboard, switch off the transfer OTP (Settings, Transfers), and note the test balance. Test mode has a test balance you can top up in the dashboard.
3. Sign in as finance person A, switch to Demo Payroll, open Finance, Payroll, choose last month and press "Post HR's payroll". No file is involved.
4. Press "Make the pay run". Add a payout account for each person (use Paystack's test mobile money numbers, or a test bank account). Skip one person to show skipping.
5. Sign in as the HR person, open HR, Pay, and press "Approve as HR".
6. Sign in as finance person B (not A) and press "Approve as finance". Person A cannot, since they made the run.
7. Press "Send now" on one line to pay a single person, then "Send all in one batch" for the rest.
8. Paystack's test webhook marks each line Paid and the books show the net salaries payment. If it has not arrived, "Check with Paystack" asks directly.
9. To show a failure, use a Paystack test number that fails, then fix the account and press "Send again" on that line only.

## To confirm in Paystack's test dashboard before building

- Transfers are enabled for the GHS test balance, and whether the test OTP step is on (turn it off for the demo).
- The exact bank and mobile money codes Paystack accepts for Ghana, from its list-banks endpoint.
- That test mode returns the same `transfer.*` webhook events as live.

## Not in this design

- Payslips, SSNIT and PAYE payments through Paystack, and tax calculation changes.
- Any live key. That is a separate decision.
