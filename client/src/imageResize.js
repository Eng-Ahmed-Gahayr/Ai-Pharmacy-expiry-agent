// Resize and compress photos in the browser before uploading to keep requests
// comfortably below Vercel's 4.5 MB serverless function body limit.

const MAX_DIMENSION = 1600;
const FALLBACK_DIMENSION = 1280;
const PASS_THROUGH_BYTES = 1.5 * 1024 * 1024;
const TARGET_MAX_BYTES = 2.5 * 1024 * 1024;
const HARD_MAX_BYTES = 4 * 1024 * 1024;

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('INVALID_IMAGE'));
    };
    img.src = url;
  });
}

async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          if (typeof bitmap.close === 'function') bitmap.close();
        },
      };
    } catch {
      // Fallback for browsers that reject imageOrientation options.
    }
  }
  const img = await loadImageElement(file);
  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    cleanup: () => {},
  };
}

function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(new Error('IMAGE_ENCODE_FAILED'))),
      'image/jpeg',
      quality
    );
  });
}

function drawResized(source, width, height, maxDim) {
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CANVAS_UNAVAILABLE');
  // Paint white behind transparent PNGs/WebPs before JPEG encoding.
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return canvas;
}

function toJpegFileName(originalName) {
  const base = String(originalName || 'photo').replace(/\.[^.]+$/, '');
  return `${base || 'photo'}.jpg`;
}

export async function resizeImageForUpload(file) {
  if (!file) return file;
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    return file;
  }

  const decoded = await decodeImage(file);
  try {
    const largest = Math.max(decoded.width, decoded.height);
    if (file.size <= PASS_THROUGH_BYTES && largest <= MAX_DIMENSION) {
      return file;
    }

    const attempts = [
      { maxDim: MAX_DIMENSION, quality: 0.85 },
      { maxDim: MAX_DIMENSION, quality: 0.72 },
      { maxDim: FALLBACK_DIMENSION, quality: 0.72 },
      { maxDim: FALLBACK_DIMENSION, quality: 0.58 },
    ];

    let lastBlob = null;
    for (const { maxDim, quality } of attempts) {
      const canvas = drawResized(decoded.source, decoded.width, decoded.height, maxDim);
      const blob = await canvasToJpegBlob(canvas, quality);
      lastBlob = blob;
      if (blob.size <= TARGET_MAX_BYTES) {
        return new File([blob], toJpegFileName(file.name), {
          type: 'image/jpeg',
          lastModified: Date.now(),
        });
      }
    }

    if (lastBlob && lastBlob.size <= HARD_MAX_BYTES) {
      return new File([lastBlob], toJpegFileName(file.name), {
        type: 'image/jpeg',
        lastModified: Date.now(),
      });
    }

    const err = new Error('IMAGE_TOO_LARGE');
    err.code = 'IMAGE_TOO_LARGE';
    throw err;
  } finally {
    decoded.cleanup();
  }
}
