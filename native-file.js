const CHUNK_SIZE = 192 * 1024;
function toBase64(bytes) {
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  return btoa(parts.join(''));
}

export function nativeImageCopyAvailable() { return typeof window.WarmDropAndroid?.copyPng === 'function'; }

export async function copyNativeImage(blob) {
  if (blob.size > 8 * 1024 * 1024) throw new Error('image-size');
  const encoded = toBase64(new Uint8Array(await blob.arrayBuffer()));
  if (!window.WarmDropAndroid.copyPng(encoded)) throw new Error('image-clipboard');
}

export function useNativeDownload(link, blob) {
  const bridge = window.WarmDropAndroid;
  if (!bridge?.chooseDownload) return;
  link.addEventListener('click', event => {
    event.preventDefault();
    const id = crypto.randomUUID();
    const handleDestination = async ({ detail }) => {
      if (detail.id !== id) return;
      window.removeEventListener('warmdrop-download', handleDestination);
      if (!detail.ready) return;
      try {
        for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE) {
          const bytes = new Uint8Array(await blob.slice(offset, offset + CHUNK_SIZE).arrayBuffer());
          if (!bridge.writeDownload(id, toBase64(bytes))) throw new Error('download-write');
        }
        bridge.finishDownload(id, true);
      } catch { bridge.finishDownload(id, false); }
    };
    window.addEventListener('warmdrop-download', handleDestination);
    if (!bridge.chooseDownload(id, link.download)) window.removeEventListener('warmdrop-download', handleDestination);
  });
}
