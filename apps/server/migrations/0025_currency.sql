-- 0.16: invoices in USD, EUR or GBP. A receipt on such an invoice is recorded in the invoice's
-- currency (amount_pesewas holds its hundredths), with the Bank of Ghana rate on the day it was
-- received and the cedis that arrived. The difference from the invoice's own rate is an exchange
-- gain or loss in the books.
ALTER TABLE receipts ADD COLUMN rate TEXT;
ALTER TABLE receipts ADD COLUMN ghs_pesewas INTEGER;
