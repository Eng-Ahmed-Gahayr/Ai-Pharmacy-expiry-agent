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
  const parsed = { gtin: '', invalidGtin: false, batchNo: '', expiryDate: '' };
  let offset = 0;

  while (offset < payload.length) {
    if (payload[offset] === GS) {
      offset += 1;
      continue;
    }

    const ai = payload.slice(offset, offset + 2);
    if (ai === '01') {
      const value = payload.slice(offset + 2, offset + 16);
      if (!/^\d{14}$/.test(value)) {
        parsed.invalidGtin = true;
        break;
      }
      if (!hasValidCheckDigit(value)) {
        parsed.invalidGtin = true;
        break;
      }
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

function expandUpcE(value) {
  if (!/^\d{8}$/.test(value)) return '';
  const numberSystem = value[0];
  const d1 = value[1];
  const d2 = value[2];
  const d3 = value[3];
  const d4 = value[4];
  const d5 = value[5];
  const d6 = value[6];
  const check = value[7];

  if (d6 <= '2') return `${numberSystem}${d1}${d2}${d6}0000${d3}${d4}${d5}${check}`;
  if (d6 === '3') return `${numberSystem}${d1}${d2}${d3}00000${d4}${d5}${check}`;
  if (d6 === '4') return `${numberSystem}${d1}${d2}${d3}${d4}00000${d5}${check}`;
  return `${numberSystem}${d1}${d2}${d3}${d4}${d5}0000${d6}${check}`;
}

function hasValidCheckDigit(value) {
  if (!/^\d{8,14}$/.test(String(value || ''))) return false;
  const digits = String(value).split('').map(Number);
  const check = digits.pop();
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    sum += digits[i] * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10 === check;
}

function hasValidFormatCheckDigit(value, format) {
  if (format === 'UPC_E') {
    const expanded = expandUpcE(value);
    return Boolean(expanded) && hasValidCheckDigit(expanded);
  }
  return hasValidCheckDigit(value);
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
    const formatNeedsCheckDigit = ['EAN_8', 'EAN_13', 'UPC_A', 'UPC_E'].includes(format);
    const numericNumberNeedsCheckDigit = /^\d+$/.test(raw) && [8, 12, 13, 14].includes(raw.length);
    if ((formatNeedsCheckDigit || numericNumberNeedsCheckDigit) && !hasValidFormatCheckDigit(raw, format)) {
      return { ok: false, error: 'INVALID_BARCODE_CHECK_DIGIT' };
    }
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
  if (elements.invalidGtin) return { ok: false, error: 'INVALID_BARCODE_CHECK_DIGIT' };
  return {
    ok: true,
    barcode: elements.gtin || raw,
    isGs1DataMatrix: true,
    batchNo: elements.batchNo,
    expiryDate: elements.expiryDate,
  };
}

module.exports = { parseBarcodeScan, parseGs1Date, parseGs1Elements, hasValidCheckDigit };
