-- Existing financial records retain an unknown deadline; no balances are changed.
ALTER TABLE ledger_entries ADD COLUMN due_date TEXT;
