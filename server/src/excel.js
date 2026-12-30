const { readSheet, SheetNotFoundError } = require('read-excel-file/node');
const { Medicine, Batch } = require('../models');
const { formatUtcDate } = require('../expiry');
const { validateRegisterInput } = require('./helpers');

const SHEET_NAME = 'Medicines';
const LEGACY_SHEET_NAME = 'Daawooyin';
const INSTRUCTIONS_SHEET = 'Instructions';
const MAX_ROWS = 500;

const TEMPLATE_HEADERS = [
  'Medicine name',
  'Strength',
  'Form',
  'Batch',
  'Quantity',
  'Expiry date',
  'Supplier',
  'Purchase price',
];

const HEADER_ALIASES = {
  medicineName: ['magacadawada', 'magaca', 'medicinename', 'medicine', 'name', 'daawo'],
  strength: ['xoogga', 'strength'],
  category: ['nooca', 'noocadawada', 'category', 'type', 'form', 'medicineform', 'dosageform'],
  batchNo: ['batch', 'batchno', 'batchnumber', 'lambarkabatchka', 'lot', 'lotno'],
  quantity: ['tirada', 'tiro', 'quantity', 'qty', 'stock'],
  expiryDate: ['taariikhdadhicitaanka', 'dhicitaan', 'expirydate', 'expiry', 'exp'],
  supplier: ['keene', 'keenaha', 'supplier'],
  purchasePrice: ['qiimahaiibka', 'qiimaha', 'qiimo', 'purchaseprice', 'price', 'unitprice'],
};

function normalizeHeaderKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function mapColumns(headerRow) {
  const colIndex = {};
  for (let i = 0; i < headerRow.length; i += 1) {
    const norm = normalizeHeaderKey(headerRow[i]);
    if (!norm) continue;
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (colIndex[field] === undefined && aliases.includes(norm)) {
        colIndex[field] = i;
      }
    }
  }
  return colIndex;
}

function cellToExpiryString(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatUtcDate(value);
  }
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function cellToString(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function isRowEmpty(row) {
  return !Array.isArray(row) || row.every(v => v === null || v === undefined || String(v).trim() === '');
}

function batchKey(medicineName, strength, batchNo) {
  return `${String(medicineName || '').trim().toLowerCase()}|${String(strength || '').trim().toLowerCase()}|${String(batchNo || '').trim().toUpperCase()}`;
}

async function buildTemplateWorkbook() {
  const sheets = [
    {
      sheet: SHEET_NAME,
      columns: [
        { width: 24 },
        { width: 12 },
        { width: 22 },
        { width: 14 },
        { width: 10 },
        { width: 22 },
        { width: 18 },
        { width: 14 },
      ],
      data: [
        TEMPLATE_HEADERS.map(h => ({ value: h, fontWeight: 'bold' })),
      ],
    },
    {
      sheet: INSTRUCTIONS_SHEET,
      columns: [{ width: 32 }, { width: 55 }],
      data: [
        [{ value: 'Instructions', fontWeight: 'bold' }, { value: 'Details', fontWeight: 'bold' }],
        [{ value: 'Sheet name' }, { value: 'Enter your data in the "Medicines" sheet.' }],
        [{ value: 'Required fields' }, { value: 'Medicine name, Form, Batch, Quantity, Expiry date.' }],
        [{ value: 'Optional fields' }, { value: 'Strength, Supplier, Purchase price.' }],
        [{ value: 'Expiry date' }, { value: 'YYYY-MM (month only = last day) or YYYY-MM-DD.' }],
        [{ value: 'Example 1' }, { value: 'Amoxicillin | 500mg | Capsule | AMX-01 | 20 | 2027-02 | SomMed | 1.5' }],
        [{ value: 'Example 2' }, { value: 'Hydrocortisone | 1% | Ointment / cream | HYD-10 | 10 | 2027-06-15 | |' }],
        [{ value: 'Note' }, { value: 'Nothing is saved until you review the preview and select Confirm.' }],
      ],
    },
  ];
  const writeXlsxFile = require('write-excel-file/node').default;
  return writeXlsxFile(sheets);
}

async function parseExcelForPreview({ buffer, pharmacyId }) {
  let rawRows;
  let sheetName = SHEET_NAME;
  try {
    rawRows = await readSheet(buffer, SHEET_NAME);
  } catch (err) {
    if (err instanceof SheetNotFoundError || /not found/i.test(String(err?.message || ''))) {
      try {
        rawRows = await readSheet(buffer, LEGACY_SHEET_NAME);
        sheetName = LEGACY_SHEET_NAME;
      } catch (legacyErr) {
        if (legacyErr instanceof SheetNotFoundError || /not found/i.test(String(legacyErr?.message || ''))) {
          return {
            ok: false,
            status: 400,
            error: 'SHEET_NOT_FOUND',
            message: `Sheet "${SHEET_NAME}" not found in workbook (legacy "${LEGACY_SHEET_NAME}" is also supported)`,
          };
        }
        return {
          ok: false,
          status: 400,
          error: 'INVALID_EXCEL',
          message: 'Could not read Excel (.xlsx) file',
        };
      }
    } else {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_EXCEL',
        message: 'Could not read Excel (.xlsx) file',
      };
    }
  }

  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'EMPTY_EXCEL',
        message: `Sheet "${sheetName}" is empty`,
    };
  }

  const headerRow = rawRows[0];
  const cols = mapColumns(headerRow);
  const requiredCols = ['medicineName', 'category', 'batchNo', 'quantity', 'expiryDate'];
  const missingCols = requiredCols.filter(f => cols[f] === undefined);
  if (missingCols.length > 0) {
    return {
      ok: false,
      status: 400,
      error: 'MISSING_COLUMNS',
      message: `Missing required columns in "${sheetName}": ${missingCols.join(', ')}`,
    };
  }

  const dataRows = rawRows.slice(1);
  if (dataRows.length > MAX_ROWS) {
    return {
      ok: false,
      status: 400,
      error: 'TOO_MANY_ROWS',
      message: `Maximum ${MAX_ROWS} rows per import`,
    };
  }

  // Load existing batches for THIS pharmacy only (strict multi-tenant scoping).
  const [meds, existingBatches] = await Promise.all([
    Medicine.find({ pharmacyId }).lean(),
    Batch.find({ pharmacyId }).lean(),
  ]);
  const medById = new Map(meds.map(m => [String(m._id), m]));
  const existingKeys = new Set();
  for (const b of existingBatches) {
    const med = medById.get(String(b.medicineId));
    if (med) {
      existingKeys.add(batchKey(med.name, med.strength || '', b.batchNo));
    }
  }

  const seenInFile = new Set();
  const rows = [];
  let valid = 0;
  let duplicates = 0;
  let invalid = 0;

  for (let i = 0; i < dataRows.length; i += 1) {
    const raw = dataRows[i];
    if (isRowEmpty(raw)) continue;
    const rowNumber = i + 2; // 1-indexed header is row 1

    const input = {
      medicineName: cellToString(raw[cols.medicineName]),
      strength: cols.strength !== undefined ? cellToString(raw[cols.strength]) : '',
      category: cellToString(raw[cols.category]),
      batchNo: cellToString(raw[cols.batchNo]),
      quantity: raw[cols.quantity],
      expiryDate: cellToExpiryString(raw[cols.expiryDate]),
      supplier: cols.supplier !== undefined ? cellToString(raw[cols.supplier]) : '',
      purchasePrice: cols.purchasePrice !== undefined ? raw[cols.purchasePrice] : '',
    };

    const checked = validateRegisterInput(input);
    const { draft, missingFields, priceError } = checked;

    let status = 'valid';
    let error = '';

    if (missingFields.length > 0 || priceError) {
      status = 'invalid';
      const parts = [];
      if (missingFields.length > 0) parts.push(`missing/invalid: ${missingFields.join(', ')}`);
      if (priceError) parts.push('invalid purchasePrice');
      error = parts.join('; ');
      invalid += 1;
    } else {
      const key = batchKey(draft.medicineName, draft.strength, draft.batchNo);
      if (existingKeys.has(key)) {
        status = 'duplicate';
        error = 'Already exists in pharmacy';
        duplicates += 1;
      } else if (seenInFile.has(key)) {
        status = 'duplicate';
        error = 'Duplicate row inside Excel file';
        duplicates += 1;
      } else {
        seenInFile.add(key);
        valid += 1;
      }
    }

    rows.push({
      rowNumber,
      ...draft,
      status,
      error,
    });
  }

  return {
    ok: true,
    rows,
    summary: {
      total: rows.length,
      valid,
      duplicates,
      invalid,
    },
  };
}

module.exports = {
  SHEET_NAME,
  TEMPLATE_HEADERS,
  buildTemplateWorkbook,
  parseExcelForPreview,
  batchKey,
};
