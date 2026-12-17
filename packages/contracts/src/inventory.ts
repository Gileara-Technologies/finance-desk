// Centra Inventory (0.19): consumable stock operations, warehouses/bins, immutable stock ledger,
// GRNs, internal stock requisitions, inter-warehouse transfers, physical stocktakes,
// fixed asset operational custody & maintenance, exception alerts, and dashboard intelligence.
// See docs/INVENTORY-0.19-PLAN.md.
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-10");
const optionalDate = z.union([date, z.literal("")]).optional().default("");
const text = (max: number) => z.string().trim().max(max);

// ---- Enums & Labels ----

export const InvItemType = z.enum(["consumable", "spare_part", "merchandise"]);
export type InvItemType = z.infer<typeof InvItemType>;
export const INV_ITEM_TYPE_LABEL: Record<InvItemType, string> = {
  consumable: "Consumable",
  spare_part: "Spare part",
  merchandise: "Merchandise",
};

export const InvMovementType = z.enum([
  "grn_in",
  "issue_out",
  "transfer_out",
  "transfer_in",
  "return_in",
  "adjustment",
  "write_off",
  "stocktake_variance",
]);
export type InvMovementType = z.infer<typeof InvMovementType>;
export const INV_MOVEMENT_TYPE_LABEL: Record<InvMovementType, string> = {
  grn_in: "Goods receipt",
  issue_out: "Stock issue",
  transfer_out: "Transfer out",
  transfer_in: "Transfer in",
  return_in: "Return to store",
  adjustment: "Adjustment",
  write_off: "Write-off",
  stocktake_variance: "Stocktake variance",
};

export const InvRefType = z.enum(["grn", "requisition", "transfer", "stocktake", "manual"]);
export type InvRefType = z.infer<typeof InvRefType>;

export const InvGrnStatus = z.enum(["draft", "posted"]);
export type InvGrnStatus = z.infer<typeof InvGrnStatus>;
export const INV_GRN_STATUS_LABEL: Record<InvGrnStatus, string> = {
  draft: "Draft",
  posted: "Posted",
};

export const InvRequisitionStatus = z.enum([
  "draft",
  "submitted",
  "approved",
  "rejected",
  "issued",
  "acknowledged",
  "cancelled",
]);
export type InvRequisitionStatus = z.infer<typeof InvRequisitionStatus>;
export const INV_REQUISITION_STATUS_LABEL: Record<InvRequisitionStatus, string> = {
  draft: "Draft",
  submitted: "Awaiting approval",
  approved: "Approved, ready to issue",
  rejected: "Rejected",
  issued: "Issued, awaiting receipt",
  acknowledged: "Acknowledged",
  cancelled: "Cancelled",
};

export const InvTransferStatus = z.enum(["draft", "in_transit", "completed", "cancelled"]);
export type InvTransferStatus = z.infer<typeof InvTransferStatus>;
export const INV_TRANSFER_STATUS_LABEL: Record<InvTransferStatus, string> = {
  draft: "Draft",
  in_transit: "In transit",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const InvStocktakeStatus = z.enum(["open", "counted", "reconciled", "cancelled"]);
export type InvStocktakeStatus = z.infer<typeof InvStocktakeStatus>;
export const INV_STOCKTAKE_STATUS_LABEL: Record<InvStocktakeStatus, string> = {
  open: "Open for counting",
  counted: "Counted, awaiting approval",
  reconciled: "Reconciled",
  cancelled: "Cancelled",
};

export const InvAssetStatus = z.enum(["active", "assigned", "maintenance", "lost", "disposed"]);
export type InvAssetStatus = z.infer<typeof InvAssetStatus>;
export const INV_ASSET_STATUS_LABEL: Record<InvAssetStatus, string> = {
  active: "Active (in store)",
  assigned: "Assigned",
  maintenance: "In maintenance",
  lost: "Lost / missing",
  disposed: "Disposed",
};

export const InvAssetCondition = z.enum(["new", "good", "fair", "poor", "damaged"]);
export type InvAssetCondition = z.infer<typeof InvAssetCondition>;
export const INV_ASSET_CONDITION_LABEL: Record<InvAssetCondition, string> = {
  new: "New",
  good: "Good",
  fair: "Fair",
  poor: "Poor",
  damaged: "Damaged",
};

export const InvCustodyAction = z.enum(["assign", "transfer", "return", "verify"]);
export type InvCustodyAction = z.infer<typeof InvCustodyAction>;
export const INV_CUSTODY_ACTION_LABEL: Record<InvCustodyAction, string> = {
  assign: "Assigned",
  transfer: "Transferred",
  return: "Returned to store",
  verify: "Verified",
};

export const InvMaintenanceType = z.enum(["preventive", "repair", "inspection", "calibration"]);
export type InvMaintenanceType = z.infer<typeof InvMaintenanceType>;
export const INV_MAINTENANCE_TYPE_LABEL: Record<InvMaintenanceType, string> = {
  preventive: "Preventive",
  repair: "Repair",
  inspection: "Inspection",
  calibration: "Calibration",
};

export const InvMaintenanceStatus = z.enum(["scheduled", "in_progress", "completed", "cancelled"]);
export type InvMaintenanceStatus = z.infer<typeof InvMaintenanceStatus>;
export const INV_MAINTENANCE_STATUS_LABEL: Record<InvMaintenanceStatus, string> = {
  scheduled: "Scheduled",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const InvAlertType = z.enum([
  "low_stock",
  "out_of_stock",
  "warranty_expiring",
  "maintenance_due",
  "repeated_adjustments",
  "high_variance",
  "dead_stock",
]);
export type InvAlertType = z.infer<typeof InvAlertType>;
export const INV_ALERT_TYPE_LABEL: Record<InvAlertType, string> = {
  low_stock: "Low stock",
  out_of_stock: "Out of stock",
  warranty_expiring: "Warranty expiring",
  maintenance_due: "Maintenance due",
  repeated_adjustments: "Repeated adjustments",
  high_variance: "High stocktake variance",
  dead_stock: "Dead stock",
};

export const InvAlertSeverity = z.enum(["info", "warning", "critical"]);
export type InvAlertSeverity = z.infer<typeof InvAlertSeverity>;

export const InvAlertStatus = z.enum(["open", "acknowledged", "resolved"]);
export type InvAlertStatus = z.infer<typeof InvAlertStatus>;

// ---- Master Data: Categories, Units, Items, Warehouses, Bins ----

export const InvCategory = z.object({
  id: z.string(),
  entityId: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
  code: z.string(),
  active: z.boolean(),
  createdAt: z.string(),
});
export type InvCategory = z.infer<typeof InvCategory>;

export const InvCategoryInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  name: text(120).min(1, "Enter the category name"),
  parentId: z.string().nullable().optional(),
  code: text(40).optional().default(""),
  active: z.boolean().optional().default(true),
});
export type InvCategoryInput = z.input<typeof InvCategoryInput>;

export const InvCategoryList = z.object({ categories: z.array(InvCategory) });
export type InvCategoryList = z.infer<typeof InvCategoryList>;

export const InvUnit = z.object({
  id: z.string(),
  entityId: z.string(),
  name: z.string(),
  abbreviation: z.string(),
  createdAt: z.string(),
});
export type InvUnit = z.infer<typeof InvUnit>;

export const InvUnitInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  name: text(60).min(1, "Enter the unit name"),
  abbreviation: text(20).min(1, "Enter the unit abbreviation"),
});
export type InvUnitInput = z.input<typeof InvUnitInput>;

export const InvUnitList = z.object({ units: z.array(InvUnit) });
export type InvUnitList = z.infer<typeof InvUnitList>;

export const InvItem = z.object({
  id: z.string(),
  entityId: z.string(),
  sku: z.string(),
  barcode: z.string(),
  name: z.string(),
  description: z.string(),
  categoryId: z.string().nullable(),
  categoryName: z.string().optional(),
  unitId: z.string().nullable(),
  unitName: z.string().optional(),
  unitAbbr: z.string().optional(),
  itemType: InvItemType,
  trackBatches: z.boolean(),
  reorderPoint: z.number(),
  /** Total on hand across the company's warehouses, on the catalogue list only. */
  onHand: z.number().optional(),
  costWavgPesewas: z.number().int(),
  active: z.boolean(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InvItem = z.infer<typeof InvItem>;

export const InvItemInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  sku: text(60).min(1, "Enter the SKU"),
  barcode: text(80).optional().default(""),
  name: text(160).min(1, "Enter the item name"),
  description: text(1000).optional().default(""),
  categoryId: z.string().nullable().optional(),
  unitId: z.string().nullable().optional(),
  itemType: InvItemType.optional().default("consumable"),
  trackBatches: z.boolean().optional().default(false),
  reorderPoint: z.number().min(0).optional().default(0),
  active: z.boolean().optional().default(true),
});
export type InvItemInput = z.input<typeof InvItemInput>;

export const InvItemList = z.object({ items: z.array(InvItem) });
export type InvItemList = z.infer<typeof InvItemList>;

export const InvBin = z.object({
  id: z.string(),
  warehouseId: z.string(),
  code: z.string(),
  name: z.string(),
  active: z.boolean(),
  createdAt: z.string(),
});
export type InvBin = z.infer<typeof InvBin>;

export const InvBinInput = z.object({
  warehouseId: z.string().min(1, "Choose the warehouse"),
  code: text(40).min(1, "Enter the bin code"),
  name: text(120).optional().default(""),
  active: z.boolean().optional().default(true),
});
export type InvBinInput = z.input<typeof InvBinInput>;

export const InvBinList = z.object({ bins: z.array(InvBin) });
export type InvBinList = z.infer<typeof InvBinList>;

export const InvWarehouse = z.object({
  id: z.string(),
  entityId: z.string(),
  entityName: z.string().optional(),
  unitId: z.string().nullable(),
  code: z.string(),
  name: z.string(),
  location: z.string(),
  managerUserId: z.string().nullable(),
  isShared: z.boolean(),
  active: z.boolean(),
  createdAt: z.string(),
  bins: z.array(InvBin).optional(),
});
export type InvWarehouse = z.infer<typeof InvWarehouse>;

export const InvWarehouseInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  unitId: z.string().nullable().optional(),
  code: text(40).min(1, "Enter the warehouse code"),
  name: text(120).min(1, "Enter the warehouse name"),
  location: text(200).optional().default(""),
  managerUserId: z.string().nullable().optional(),
  isShared: z.boolean().optional().default(false),
  active: z.boolean().optional().default(true),
});
export type InvWarehouseInput = z.input<typeof InvWarehouseInput>;

export const InvWarehouseList = z.object({ warehouses: z.array(InvWarehouse) });
export type InvWarehouseList = z.infer<typeof InvWarehouseList>;

// ---- Stock Levels & Immutable Stock Movements ----

export const InvStockLevel = z.object({
  id: z.string(),
  entityId: z.string(),
  warehouseId: z.string(),
  warehouseName: z.string().optional(),
  binId: z.string().nullable(),
  binCode: z.string().nullable().optional(),
  itemId: z.string(),
  sku: z.string().optional(),
  itemName: z.string().optional(),
  unitAbbr: z.string().optional(),
  qtyOnHand: z.number(),
  qtyReserved: z.number(),
  qtyAvailable: z.number(),
  qtyDamaged: z.number(),
  reorderPoint: z.number(),
  costWavgPesewas: z.number().int().optional(),
  totalValuePesewas: z.number().int().optional(),
  lowStock: z.boolean().optional(),
  updatedAt: z.string(),
});
export type InvStockLevel = z.infer<typeof InvStockLevel>;

export const InvStockLevelList = z.object({
  levels: z.array(InvStockLevel),
  totalValuePesewas: z.number().int(),
});
export type InvStockLevelList = z.infer<typeof InvStockLevelList>;

export const InvStockMovement = z.object({
  id: z.string(),
  entityId: z.string(),
  warehouseId: z.string(),
  warehouseName: z.string().optional(),
  binId: z.string().nullable(),
  itemId: z.string(),
  sku: z.string().optional(),
  itemName: z.string().optional(),
  movementType: InvMovementType,
  qtyDelta: z.number(),
  unitCostPesewas: z.number().int(),
  batchNo: z.string(),
  expiryOn: z.string().nullable(),
  refType: InvRefType,
  refId: z.string().nullable(),
  actorUserId: z.string(),
  custodianUserId: z.string().nullable(),
  approvedByUserId: z.string().nullable(),
  evidenceKey: z.string(),
  note: z.string(),
  createdAt: z.string(),
});
export type InvStockMovement = z.infer<typeof InvStockMovement>;

export const InvStockMovementList = z.object({ movements: z.array(InvStockMovement) });
export type InvStockMovementList = z.infer<typeof InvStockMovementList>;

export const InvAdjustmentInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  warehouseId: z.string().min(1, "Choose the warehouse"),
  binId: z.string().nullable().optional(),
  itemId: z.string().min(1, "Choose the item"),
  movementType: z.enum(["adjustment", "write_off", "return_in"]),
  qtyDelta: z.number().refine((v) => v !== 0, "Quantity change cannot be zero"),
  unitCostPesewas: z.number().int().min(0).optional(),
  batchNo: text(80).optional().default(""),
  expiryOn: optionalDate,
  evidenceKey: text(240).optional().default(""),
  note: text(500).min(3, "Explain the reason for this adjustment"),
});
export type InvAdjustmentInput = z.input<typeof InvAdjustmentInput>;

// ---- Goods Receipt Notes (GRNs) ----

export const InvGrnLine = z.object({
  id: z.string(),
  grnId: z.string(),
  itemId: z.string(),
  sku: z.string().optional(),
  itemName: z.string().optional(),
  poLineId: z.string().nullable(),
  qtyExpected: z.number(),
  qtyReceived: z.number(),
  qtyRejected: z.number(),
  unitCostPesewas: z.number().int(),
  batchNo: z.string(),
  expiryOn: z.string().nullable(),
  createAsset: z.boolean(),
});
export type InvGrnLine = z.infer<typeof InvGrnLine>;

export const InvGrnLineInput = z.object({
  itemId: z.string().min(1, "Choose an item"),
  poLineId: z.string().nullable().optional(),
  qtyExpected: z.number().min(0).optional().default(0),
  qtyReceived: z.number().min(0),
  qtyRejected: z.number().min(0).optional().default(0),
  unitCostPesewas: z.number().int().min(0),
  batchNo: text(80).optional().default(""),
  expiryOn: optionalDate,
  createAsset: z.boolean().optional().default(false),
});
export type InvGrnLineInput = z.input<typeof InvGrnLineInput>;

export const InvGrn = z.object({
  id: z.string(),
  entityId: z.string(),
  grnNo: z.string(),
  warehouseId: z.string(),
  warehouseName: z.string().optional(),
  purchaseOrderId: z.string().nullable(),
  supplierName: z.string(),
  deliveryNoteNo: z.string(),
  receivedBy: z.string(),
  receivedOn: z.string(),
  status: InvGrnStatus,
  evidenceKey: z.string(),
  note: z.string(),
  createdAt: z.string(),
  lines: z.array(InvGrnLine).optional(),
});
export type InvGrn = z.infer<typeof InvGrn>;

export const InvGrnInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  warehouseId: z.string().min(1, "Choose the receiving warehouse"),
  purchaseOrderId: z.string().nullable().optional(),
  supplierName: text(160).optional().default(""),
  deliveryNoteNo: text(80).optional().default(""),
  receivedOn: optionalDate,
  evidenceKey: text(240).optional().default(""),
  note: text(1000).optional().default(""),
  lines: z.array(InvGrnLineInput).min(1, "Add at least one line item").max(100),
  postNow: z.boolean().optional().default(false),
});
export type InvGrnInput = z.input<typeof InvGrnInput>;

export const InvGrnList = z.object({ grns: z.array(InvGrn) });
export type InvGrnList = z.infer<typeof InvGrnList>;

// ---- Internal Stock Requisitions ----

export const InvRequisitionLine = z.object({
  id: z.string(),
  requisitionId: z.string(),
  itemId: z.string(),
  sku: z.string().optional(),
  itemName: z.string().optional(),
  qtyRequested: z.number(),
  qtyApproved: z.number(),
  qtyIssued: z.number(),
  note: z.string(),
});
export type InvRequisitionLine = z.infer<typeof InvRequisitionLine>;

export const InvRequisitionLineInput = z.object({
  itemId: z.string().min(1, "Choose an item"),
  qtyRequested: z.number().positive("Quantity must be greater than zero"),
  note: text(300).optional().default(""),
});
export type InvRequisitionLineInput = z.input<typeof InvRequisitionLineInput>;

export const InvRequisition = z.object({
  id: z.string(),
  entityId: z.string(),
  reqNo: z.string(),
  unitId: z.string().nullable(),
  warehouseId: z.string(),
  warehouseName: z.string().optional(),
  requestedBy: z.string(),
  neededBy: z.string().nullable(),
  purpose: z.string(),
  status: InvRequisitionStatus,
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  issuedBy: z.string().nullable(),
  issuedAt: z.string().nullable(),
  acknowledgedBy: z.string().nullable(),
  acknowledgedAt: z.string().nullable(),
  signatureData: z.string(),
  createdAt: z.string(),
  lines: z.array(InvRequisitionLine).optional(),
});
export type InvRequisition = z.infer<typeof InvRequisition>;

export const InvRequisitionInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  unitId: z.string().nullable().optional(),
  warehouseId: z.string().min(1, "Choose the issuing warehouse"),
  neededBy: optionalDate,
  purpose: text(1000).min(3, "State the purpose of the request"),
  lines: z.array(InvRequisitionLineInput).min(1, "Add at least one item").max(50),
  submit: z.boolean().optional().default(true),
});
export type InvRequisitionInput = z.input<typeof InvRequisitionInput>;

export const InvRequisitionDecideInput = z.object({
  decision: z.enum(["approve", "reject"]),
  lines: z.array(z.object({ lineId: z.string(), qtyApproved: z.number().min(0) })).optional(),
  note: text(500).optional().default(""),
});
export type InvRequisitionDecideInput = z.input<typeof InvRequisitionDecideInput>;

export const InvRequisitionIssueInput = z.object({
  lines: z.array(z.object({ lineId: z.string(), qtyIssued: z.number().min(0) })).optional(),
  custodianUserId: z.string().optional(),
  note: text(500).optional().default(""),
});
export type InvRequisitionIssueInput = z.input<typeof InvRequisitionIssueInput>;

export const InvRequisitionAckInput = z.object({
  signatureData: text(4000).optional().default(""),
  note: text(500).optional().default(""),
});
export type InvRequisitionAckInput = z.input<typeof InvRequisitionAckInput>;

export const InvRequisitionList = z.object({ requisitions: z.array(InvRequisition) });
export type InvRequisitionList = z.infer<typeof InvRequisitionList>;

// ---- Inter-Warehouse / Inter-Subsidiary Transfers ----

export const InvTransferLine = z.object({
  id: z.string(),
  transferId: z.string(),
  itemId: z.string(),
  sku: z.string().optional(),
  itemName: z.string().optional(),
  qtySent: z.number(),
  qtyReceived: z.number(),
  note: z.string(),
});
export type InvTransferLine = z.infer<typeof InvTransferLine>;

export const InvTransferLineInput = z.object({
  itemId: z.string().min(1, "Choose an item"),
  qtySent: z.number().positive("Quantity must be greater than zero"),
  note: text(300).optional().default(""),
});
export type InvTransferLineInput = z.input<typeof InvTransferLineInput>;

export const InvTransfer = z.object({
  id: z.string(),
  transferNo: z.string(),
  fromEntityId: z.string(),
  fromWarehouseId: z.string(),
  fromWarehouseName: z.string().optional(),
  toEntityId: z.string(),
  toWarehouseId: z.string(),
  toWarehouseName: z.string().optional(),
  status: InvTransferStatus,
  dispatchedBy: z.string().nullable(),
  dispatchedAt: z.string().nullable(),
  receivedBy: z.string().nullable(),
  receivedAt: z.string().nullable(),
  note: z.string(),
  createdAt: z.string(),
  lines: z.array(InvTransferLine).optional(),
});
export type InvTransfer = z.infer<typeof InvTransfer>;

export const InvTransferInput = z.object({
  fromEntityId: z.string().min(1, "Choose the source company"),
  fromWarehouseId: z.string().min(1, "Choose the source warehouse"),
  toEntityId: z.string().min(1, "Choose the destination company"),
  toWarehouseId: z.string().min(1, "Choose the destination warehouse"),
  note: text(1000).optional().default(""),
  lines: z.array(InvTransferLineInput).min(1, "Add at least one item").max(100),
});
export type InvTransferInput = z.input<typeof InvTransferInput>;

export const InvTransferReceiveInput = z.object({
  lines: z.array(z.object({ lineId: z.string(), qtyReceived: z.number().min(0), note: text(300).optional().default("") })).optional(),
  note: text(500).optional().default(""),
});
export type InvTransferReceiveInput = z.input<typeof InvTransferReceiveInput>;

export const InvTransferList = z.object({ transfers: z.array(InvTransfer) });
export type InvTransferList = z.infer<typeof InvTransferList>;

// ---- Physical Stocktakes ----

export const InvStocktakeLine = z.object({
  id: z.string(),
  stocktakeId: z.string(),
  itemId: z.string(),
  sku: z.string().optional(),
  itemName: z.string().optional(),
  qtySystem: z.number(),
  qtyCounted: z.number().nullable(),
  variance: z.number(),
  unitCostPesewas: z.number().int(),
  reason: z.string(),
});
export type InvStocktakeLine = z.infer<typeof InvStocktakeLine>;

export const InvStocktake = z.object({
  id: z.string(),
  entityId: z.string(),
  countNo: z.string(),
  warehouseId: z.string(),
  warehouseName: z.string().optional(),
  status: InvStocktakeStatus,
  countedBy: z.string().nullable(),
  countedAt: z.string().nullable(),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  note: z.string(),
  createdAt: z.string(),
  lines: z.array(InvStocktakeLine).optional(),
});
export type InvStocktake = z.infer<typeof InvStocktake>;

export const InvStocktakeInput = z.object({
  entityId: z.string().min(1, "Choose the company"),
  warehouseId: z.string().min(1, "Choose the warehouse"),
  itemIds: z.array(z.string()).optional(),
  note: text(1000).optional().default(""),
});
export type InvStocktakeInput = z.input<typeof InvStocktakeInput>;

export const InvStocktakeCountInput = z.object({
  lines: z.array(
    z.object({
      lineId: z.string(),
      qtyCounted: z.number().min(0),
      reason: text(300).optional().default(""),
    }),
  ).min(1, "Submit at least one counted line"),
  note: text(500).optional().default(""),
});
export type InvStocktakeCountInput = z.input<typeof InvStocktakeCountInput>;

export const InvStocktakeApproveInput = z.object({
  note: text(500).optional().default(""),
});
export type InvStocktakeApproveInput = z.input<typeof InvStocktakeApproveInput>;

export const InvStocktakeList = z.object({ stocktakes: z.array(InvStocktake) });
export type InvStocktakeList = z.infer<typeof InvStocktakeList>;

// ---- Fixed Assets: Operational Register, Custody, Maintenance, Verification ----

export const InvAsset = z.object({
  id: z.string(),
  entityId: z.string(),
  name: z.string(),
  category: z.string(),
  acquiredOn: z.string(),
  costPesewas: z.number().int(),
  residualPesewas: z.number().int(),
  lifeMonths: z.number().int(),
  location: z.string(),
  serial: z.string(),
  disposedOn: z.string().nullable(),
  proceedsPesewas: z.number().int().nullable(),
  // Operational custody fields added in 0044_inventory.sql
  assetTag: z.string().nullable(),
  status: InvAssetStatus,
  condition: InvAssetCondition,
  custodianUserId: z.string().nullable(),
  departmentUnitId: z.string().nullable(),
  warehouseId: z.string().nullable(),
  warrantyExpiresOn: z.string().nullable(),
  purchaseOrderId: z.string().nullable(),
  grnId: z.string().nullable(),
  notes: z.string(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type InvAsset = z.infer<typeof InvAsset>;

export const InvAssetList = z.object({ assets: z.array(InvAsset) });
export type InvAssetList = z.infer<typeof InvAssetList>;

export const InvAssetUpdateInput = z.object({
  assetTag: text(60).nullable().optional(),
  status: InvAssetStatus.optional(),
  condition: InvAssetCondition.optional(),
  location: text(120).optional(),
  departmentUnitId: z.string().nullable().optional(),
  warehouseId: z.string().nullable().optional(),
  warrantyExpiresOn: optionalDate,
  notes: text(1000).optional(),
});
export type InvAssetUpdateInput = z.input<typeof InvAssetUpdateInput>;

export const InvAssetCustody = z.object({
  id: z.string(),
  assetId: z.string(),
  assetName: z.string().optional(),
  assetTag: z.string().nullable().optional(),
  entityId: z.string(),
  action: InvCustodyAction,
  fromUserId: z.string().nullable(),
  toUserId: z.string().nullable(),
  departmentUnitId: z.string().nullable(),
  location: z.string(),
  condition: InvAssetCondition,
  acknowledgedBy: z.string().nullable(),
  acknowledgedAt: z.string().nullable(),
  signatureData: z.string(),
  evidenceKey: z.string(),
  note: z.string(),
  actorUserId: z.string(),
  createdAt: z.string(),
});
export type InvAssetCustody = z.infer<typeof InvAssetCustody>;

export const InvAssetCustodyInput = z.object({
  action: InvCustodyAction,
  toUserId: z.string().nullable().optional(),
  departmentUnitId: z.string().nullable().optional(),
  warehouseId: z.string().nullable().optional(),
  location: text(160).optional().default(""),
  condition: InvAssetCondition.optional().default("good"),
  evidenceKey: text(240).optional().default(""),
  note: text(1000).optional().default(""),
});
export type InvAssetCustodyInput = z.input<typeof InvAssetCustodyInput>;

export const InvAssetCustodyAckInput = z.object({
  signatureData: text(4000).optional().default(""),
  note: text(500).optional().default(""),
});
export type InvAssetCustodyAckInput = z.input<typeof InvAssetCustodyAckInput>;

export const InvAssetCustodyList = z.object({ custody: z.array(InvAssetCustody) });
export type InvAssetCustodyList = z.infer<typeof InvAssetCustodyList>;

export const InvAssetMaintenance = z.object({
  id: z.string(),
  assetId: z.string(),
  assetName: z.string().optional(),
  assetTag: z.string().nullable().optional(),
  entityId: z.string(),
  maintenanceType: InvMaintenanceType,
  scheduledOn: z.string(),
  completedOn: z.string().nullable(),
  vendorName: z.string(),
  costPesewas: z.number().int(),
  status: InvMaintenanceStatus,
  nextDueOn: z.string().nullable(),
  notes: z.string(),
  actorUserId: z.string(),
  createdAt: z.string(),
});
export type InvAssetMaintenance = z.infer<typeof InvAssetMaintenance>;

export const InvAssetMaintenanceInput = z.object({
  maintenanceType: InvMaintenanceType,
  scheduledOn: date,
  completedOn: optionalDate,
  vendorName: text(160).optional().default(""),
  costPesewas: z.number().int().min(0).optional().default(0),
  status: InvMaintenanceStatus.optional().default("scheduled"),
  nextDueOn: optionalDate,
  notes: text(1000).optional().default(""),
});
export type InvAssetMaintenanceInput = z.input<typeof InvAssetMaintenanceInput>;

export const InvAssetMaintenanceUpdateInput = z.object({
  status: InvMaintenanceStatus.optional(),
  completedOn: optionalDate,
  vendorName: text(160).optional(),
  costPesewas: z.number().int().min(0).optional(),
  nextDueOn: optionalDate,
  notes: text(1000).optional(),
});
export type InvAssetMaintenanceUpdateInput = z.input<typeof InvAssetMaintenanceUpdateInput>;

export const InvAssetMaintenanceList = z.object({ maintenance: z.array(InvAssetMaintenance) });
export type InvAssetMaintenanceList = z.infer<typeof InvAssetMaintenanceList>;

export const InvAssetDetail = z.object({
  asset: InvAsset,
  custody: z.array(InvAssetCustody),
  maintenance: z.array(InvAssetMaintenance),
});
export type InvAssetDetail = z.infer<typeof InvAssetDetail>;

// ---- Exception Alerts ----

export const InvAlert = z.object({
  id: z.string(),
  entityId: z.string(),
  warehouseId: z.string().nullable(),
  itemId: z.string().nullable(),
  assetId: z.string().nullable(),
  alertType: InvAlertType,
  severity: InvAlertSeverity,
  message: z.string(),
  status: InvAlertStatus,
  ackedBy: z.string().nullable(),
  ackedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type InvAlert = z.infer<typeof InvAlert>;

export const InvAlertList = z.object({ alerts: z.array(InvAlert) });
export type InvAlertList = z.infer<typeof InvAlertList>;

export const InvAlertActionInput = z.object({
  status: z.enum(["acknowledged", "resolved"]),
});
export type InvAlertActionInput = z.input<typeof InvAlertActionInput>;

// ---- Options & Dashboard / Intelligence ----

export const InvOptions = z.object({
  units: z.array(z.object({ id: z.string(), name: z.string(), path: z.array(z.string()), legalId: z.string(), role: z.string(), team: z.boolean() })),
  warehouses: z.array(InvWarehouse),
  categories: z.array(InvCategory),
  uom: z.array(InvUnit),
  people: z.array(z.object({ email: z.string(), name: z.string() })),
  canManage: z.boolean(),
  canOperate: z.boolean(),
});
export type InvOptions = z.infer<typeof InvOptions>;

export const InvWarehouseValuation = z.object({
  warehouseId: z.string(),
  warehouseName: z.string(),
  skuCount: z.number().int(),
  totalQty: z.number(),
  totalValuePesewas: z.number().int(),
  lowStockCount: z.number().int(),
});
export type InvWarehouseValuation = z.infer<typeof InvWarehouseValuation>;

export const InvDeadStockItem = z.object({
  itemId: z.string(),
  sku: z.string(),
  itemName: z.string(),
  warehouseId: z.string(),
  warehouseName: z.string(),
  qtyOnHand: z.number(),
  valuePesewas: z.number().int(),
  lastMovementAt: z.string().nullable(),
  daysIdle: z.number().int(),
});
export type InvDeadStockItem = z.infer<typeof InvDeadStockItem>;

export const InvBurnRateItem = z.object({
  itemId: z.string(),
  sku: z.string(),
  itemName: z.string(),
  qtyOnHand: z.number(),
  issuedLast30Days: z.number(),
  avgDailyBurn: z.number(),
  daysRemaining: z.number().nullable(),
});
export type InvBurnRateItem = z.infer<typeof InvBurnRateItem>;

export const InvDashboard = z.object({
  entityId: z.string(),
  kpis: z.object({
    totalSkus: z.number().int(),
    totalStockValuePesewas: z.number().int(),
    lowStockCount: z.number().int(),
    outOfStockCount: z.number().int(),
    pendingRequisitions: z.number().int(),
    inTransitTransfers: z.number().int(),
    openStocktakes: z.number().int(),
    activeAssets: z.number().int(),
    openAlerts: z.number().int(),
    waitingForMe: z.number().int(),
  }),
  valuationByWarehouse: z.array(InvWarehouseValuation),
  openAlerts: z.array(InvAlert),
  recentMovements: z.array(InvStockMovement),
  deadStock: z.array(InvDeadStockItem),
  burnRate: z.array(InvBurnRateItem),
});
export type InvDashboard = z.infer<typeof InvDashboard>;

// ---- Endpoints Registry ----

export const inventoryEndpoints = {
  "GET /api/inventory/options": { response: InvOptions },
  "GET /api/inventory/dashboard": { response: InvDashboard },

  "GET /api/inventory/categories": { response: InvCategoryList },
  "POST /api/inventory/categories": { body: InvCategoryInput, response: InvCategory },
  "PUT /api/inventory/categories/:id": { body: InvCategoryInput, response: InvCategory },

  "GET /api/inventory/units": { response: InvUnitList },
  "POST /api/inventory/units": { body: InvUnitInput, response: InvUnit },

  "GET /api/inventory/items": { response: InvItemList },
  "POST /api/inventory/items": { body: InvItemInput, response: InvItem },
  "PUT /api/inventory/items/:id": { body: InvItemInput, response: InvItem },
  "DELETE /api/inventory/items/:id": { response: z.object({ ok: z.literal(true) }) },

  "GET /api/inventory/warehouses": { response: InvWarehouseList },
  "POST /api/inventory/warehouses": { body: InvWarehouseInput, response: InvWarehouse },
  "PUT /api/inventory/warehouses/:id": { body: InvWarehouseInput, response: InvWarehouse },
  "GET /api/inventory/warehouses/:id/bins": { response: InvBinList },
  "POST /api/inventory/warehouses/:id/bins": { body: InvBinInput, response: InvBin },

  "GET /api/inventory/levels": { response: InvStockLevelList },
  "GET /api/inventory/movements": { response: InvStockMovementList },
  "POST /api/inventory/adjustments": { body: InvAdjustmentInput, response: InvStockMovement },

  "GET /api/inventory/grns": { response: InvGrnList },
  "POST /api/inventory/grns": { body: InvGrnInput, response: InvGrn },
  "GET /api/inventory/grns/:id": { response: InvGrn },
  "POST /api/inventory/grns/:id/post": { response: InvGrn },

  "GET /api/inventory/requisitions": { response: InvRequisitionList },
  "POST /api/inventory/requisitions": { body: InvRequisitionInput, response: InvRequisition },
  "GET /api/inventory/requisitions/:id": { response: InvRequisition },
  "POST /api/inventory/requisitions/:id/submit": { response: InvRequisition },
  "POST /api/inventory/requisitions/:id/decide": { body: InvRequisitionDecideInput, response: InvRequisition },
  "POST /api/inventory/requisitions/:id/issue": { body: InvRequisitionIssueInput, response: InvRequisition },
  "POST /api/inventory/requisitions/:id/acknowledge": { body: InvRequisitionAckInput, response: InvRequisition },
  "POST /api/inventory/requisitions/:id/cancel": { response: InvRequisition },

  "GET /api/inventory/transfers": { response: InvTransferList },
  "POST /api/inventory/transfers": { body: InvTransferInput, response: InvTransfer },
  "GET /api/inventory/transfers/:id": { response: InvTransfer },
  "POST /api/inventory/transfers/:id/dispatch": { response: InvTransfer },
  "POST /api/inventory/transfers/:id/receive": { body: InvTransferReceiveInput, response: InvTransfer },
  "POST /api/inventory/transfers/:id/cancel": { response: InvTransfer },

  "GET /api/inventory/stocktakes": { response: InvStocktakeList },
  "POST /api/inventory/stocktakes": { body: InvStocktakeInput, response: InvStocktake },
  "GET /api/inventory/stocktakes/:id": { response: InvStocktake },
  "POST /api/inventory/stocktakes/:id/count": { body: InvStocktakeCountInput, response: InvStocktake },
  "POST /api/inventory/stocktakes/:id/approve": { body: InvStocktakeApproveInput, response: InvStocktake },
  "POST /api/inventory/stocktakes/:id/cancel": { response: InvStocktake },

  "GET /api/inventory/assets": { response: InvAssetList },
  "GET /api/inventory/assets/:id": { response: InvAssetDetail },
  "PUT /api/inventory/assets/:id": { body: InvAssetUpdateInput, response: InvAsset },
  "POST /api/inventory/assets/:id/custody": { body: InvAssetCustodyInput, response: InvAssetCustody },
  "POST /api/inventory/custody/:id/acknowledge": { body: InvAssetCustodyAckInput, response: InvAssetCustody },
  "GET /api/inventory/assets/:id/maintenance": { response: InvAssetMaintenanceList },
  "POST /api/inventory/assets/:id/maintenance": { body: InvAssetMaintenanceInput, response: InvAssetMaintenance },
  "PUT /api/inventory/maintenance/:id": { body: InvAssetMaintenanceUpdateInput, response: InvAssetMaintenance },

  "GET /api/inventory/alerts": { response: InvAlertList },
  "POST /api/inventory/alerts/:id": { body: InvAlertActionInput, response: InvAlert },
} as const;
