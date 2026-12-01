const MAX_PREVIEW_BYTES = 24 * 1024 * 1024;
const MAX_COPY_PIXELS = 32_000_000;
const heicBrands = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis']);

export async function imageType(blob) {
  if (blob.size < 12 || blob.size > MAX_PREVIEW_BYTES) return '';
  const bytes = new Uint8Array(await blob.slice(0, 48).arrayBuffer());
  const ascii = (offset, count) => String.fromCharCode(...bytes.subarray(offset, offset + count));
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (ascii(4, 4) === 'ftyp' && heicBrands.has(ascii(8, 4))) return 'image/heic';
  return '';
}

export async function imageAsPng(image, original) {
  await image.decode();
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height || width * height > MAX_COPY_PIXELS) throw new Error('image-size');
  if (original.type === 'image/png') return original;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d').drawImage(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('image-encode')), 'image/png'));
}

export function copyImage(image, original) {
  // Give the clipboard the pending PNG in the click handler so WebKit can use the user gesture.
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': imageAsPng(image, original) })]);
}
