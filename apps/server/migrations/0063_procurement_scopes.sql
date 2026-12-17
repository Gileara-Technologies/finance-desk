-- Who a purchase is for (Release B). A requisition belongs to a company; it can also say which of
-- that company's service or component units it is raised for. The holding company can buy for
-- itself or for the whole group: for_group marks a purchase that serves every company.
ALTER TABLE proc_requisitions ADD COLUMN org_unit_id TEXT REFERENCES org_units (id);
ALTER TABLE proc_requisitions ADD COLUMN for_group INTEGER NOT NULL DEFAULT 0;
