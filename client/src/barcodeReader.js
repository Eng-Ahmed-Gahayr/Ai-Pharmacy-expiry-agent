const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const IMAGE_LIMIT_BYTES = 5 * 1024 * 1024;

export async function decodeBarcodeImage(file) {
  if (!file || !IMAGE_TYPES.has(file.type)) {
    throw Object.assign(new Error('Barcode image must be JPEG, PNG, or WebP'), { code: 'INVALID_IMAGE_TYPE' });
  }
  if (file.size > IMAGE_LIMIT_BYTES) {
    throw Object.assign(new Error('Barcode image must be 5 MB or smaller'), { code: 'IMAGE_TOO_LARGE' });
  }

  const [{ BrowserMultiFormatReader }, { BarcodeFormat, ChecksumException, DecodeHintType }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ]);
  const reader = new BrowserMultiFormatReader(new Map([
    [DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.DATA_MATRIX,
    ]],
    [DecodeHintType.TRY_HARDER, true],
  ]));

  const objectUrl = URL.createObjectURL(file);
  try {
    const result = await reader.decodeFromImageUrl(objectUrl);
    return {
      barcode: result.getText(),
      format: BarcodeFormat[result.getBarcodeFormat()],
    };
  } catch (err) {
    if (err instanceof ChecksumException) {
      throw Object.assign(new Error('Barcode check digit is invalid'), { code: 'INVALID_BARCODE_CHECK_DIGIT' });
    }
    throw err;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
