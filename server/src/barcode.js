const GS = '\u001d';

function parseGs1Date(value) {
  if (!/^\d{6}$/.test(value || '')) return '';
  const year = 2000 + Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const encodedDay = Number(value.slice(4, 6));
  if (month < 1 || month > 12) return '';
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = encodedDay === 0 ? lastDay : encodedDay;
  if (day < 1 || day > lastDay) return '';
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseGs1Elements(payload) {
  const parsed = { gtin: '', batchNo: '', expiryDate: '' };
  let offset = 0;

  while (offset < payload.length) {
    if (payload[offset] === GS) {
      offset += 1;
      continue;
    }

    const ai = payload.slice(offset, offset + 2);
    if (ai === '01') {
      const value = payload.slice(offset + 2, offset + 16);
      if (!/^\d{14}$/.test(value)) break;
      parsed.gtin = value;
      offset += 16;
      continue;
    }
    if (ai === '17') {
      const value = payload.slice(offset + 2, offset + 8);
      parsed.expiryDate = parseGs1Date(value);
      offset += 8;
      continue;
    }
    if (ai === '10') {
      const nextSeparator = payload.indexOf(GS, offset + 2);
      const end = nextSeparator < 0 ? payload.length : nextSeparator;
      const value = payload.slice(offset + 2, end);
      if (!value || value.length > 20) break;
      parsed.batchNo = value;
      offset = end;
      continue;
    }

    // Stop on an unsupported AI instead of guessing where its value ends.
    break;
  }

  return parsed;
}

function parseBarcodeScan(input, inputFormat) {
  if (typeof input !== 'string') return { ok: false, error: 'BARCODE_REQUIRED' };
  const raw = input.trim();
  if (!raw || raw.length > 200) return { ok: false, error: 'BARCODE_REQUIRED' };

  const format = String(inputFormat || '').toUpperCase();
  const isDataMatrix = format === 'DATA_MATRIX';
  const hasGs1Prefix = raw.startsWith(']d2') || raw.startsWith(GS);
  const isGs1DataMatrix = isDataMatrix && hasGs1Prefix;
  if (!isGs1DataMatrix && /[\u0000-\u001f\u007f]/.test(raw)) {
    return { ok: false, error: 'INVALID_BARCODE' };
  }

  if (!isGs1DataMatrix) {
    return {
      ok: true,
      barcode: raw,
      isGs1DataMatrix: false,
      batchNo: '',
      expiryDate: '',
    };
  }

  const payload = raw.startsWith(']d2') ? raw.slice(3) : raw.slice(1);
  const elements = parseGs1Elements(payload);
  return {
    ok: true,
    barcode: elements.gtin || raw,
    isGs1DataMatrix: true,
    batchNo: elements.batchNo,
    expiryDate: elements.expiryDate,
  };
}

module.exports = { parseBarcodeScan, parseGs1Date, parseGs1Elements };
