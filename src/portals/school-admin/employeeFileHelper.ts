export interface EncodedEmployeeFile {
  fileName: string;
  mimeType: string;
  fileSize: number;
  dataUrl: string;
}

const MAX_ENCODED_DATAURL_CHARS = 680000;
const MAX_RAW_PDF_BYTES = 480000;
const ALLOWED_EXT_RE = /\.(jpe?g|png|pdf)$/i;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function compressImageDataUrl(dataUrl: string, mimeType: string, targetChars = 560000): Promise<{ dataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        let width = img.width || 800;
        let height = img.height || 800;
        const maxDim = 1400;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl, mimeType });
          return;
        }
        if (mimeType === 'image/png') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(img, 0, 0, width, height);

        let quality = 0.84;
        let outMime = mimeType === 'image/png' && dataUrl.length <= targetChars ? 'image/png' : 'image/jpeg';
        let outUrl = outMime === 'image/png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', quality);
        while (outUrl.length > targetChars && quality > 0.35) {
          quality -= 0.12;
          outMime = 'image/jpeg';
          outUrl = canvas.toDataURL('image/jpeg', quality);
        }
        if (outUrl.length > targetChars) {
          const scale = 0.7;
          canvas.width = Math.max(200, Math.round(width * scale));
          canvas.height = Math.max(200, Math.round(height * scale));
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          outUrl = canvas.toDataURL('image/jpeg', 0.65);
          outMime = 'image/jpeg';
        }
        resolve({ dataUrl: outUrl, mimeType: outMime });
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Image decoding failed. Please upload a valid JPG or PNG image.'));
    img.src = dataUrl;
  });
}

export async function prepareEmployeeUploadFile(file: File): Promise<EncodedEmployeeFile> {
  const fileName = file.name || 'document';
  const extMatch = fileName.match(ALLOWED_EXT_RE);
  const rawMime = (file.type || '').toLowerCase();

  if (!extMatch && !['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'].includes(rawMime)) {
    throw new Error(`Unsupported file "${fileName}". Only PDF, JPG, JPEG, and PNG files are allowed.`);
  }

  const isPdf = rawMime === 'application/pdf' || /\.pdf$/i.test(fileName);
  if (isPdf) {
    if (file.size > MAX_RAW_PDF_BYTES) {
      throw new Error(`PDF "${fileName}" (${Math.round(file.size / 1024)} KB) exceeds the 480 KB upload limit. Please compress the PDF first.`);
    }
    const dataUrl = await readFileAsDataUrl(file);
    if (dataUrl.length > MAX_ENCODED_DATAURL_CHARS) {
      throw new Error(`PDF "${fileName}" exceeds the encoded upload limit.`);
    }
    return {
      fileName,
      mimeType: 'application/pdf',
      fileSize: file.size,
      dataUrl,
    };
  }

  const normalizedMime = rawMime === 'image/png' ? 'image/png' : 'image/jpeg';
  const rawDataUrl = await readFileAsDataUrl(file);
  let finalDataUrl = rawDataUrl;
  let finalMime = normalizedMime;

  if (rawDataUrl.length > 480000 || normalizedMime === 'image/jpeg') {
    const compressed = await compressImageDataUrl(rawDataUrl, normalizedMime);
    if (compressed.dataUrl.length <= rawDataUrl.length || rawDataUrl.length > MAX_ENCODED_DATAURL_CHARS) {
      finalDataUrl = compressed.dataUrl;
      finalMime = compressed.mimeType;
    }
  }

  if (finalDataUrl.length > MAX_ENCODED_DATAURL_CHARS) {
    throw new Error(`Image "${fileName}" could not be compressed below 500 KB.`);
  }

  const approxBytes = Math.round((finalDataUrl.split(',')[1]?.length || 0) * 0.75);
  return {
    fileName,
    mimeType: finalMime,
    fileSize: approxBytes || file.size,
    dataUrl: finalDataUrl,
  };
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
