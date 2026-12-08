import {t} from './i18n.js?v=pair-dialog2';

export const isFinalCutBundle = name => /\.fcpxmld$/i.test(name);
export const MAX_PACKED_BYTES = 64 * 1024 ** 2;
const MAX_ENTRIES = 2048;

export function bundleHint() {
  return t('这是 Final Cut Pro 工程包。请拖入原始工程包，或在 Finder 中压缩成 ZIP 再发送。');
}

export async function archiveBundle(root, budget = MAX_PACKED_BYTES) {
  const {Zip,ZipPassThrough} = await import('./vendor/fflate/browser.js?v=streamhash2');
  const parts = [];
  const zip = new Zip((error, bytes) => {
    if (error) throw error;
    parts.push(bytes);
  });
  let entries = 0, size = 0;
  async function visit(entry, parent, depth) {
    if (++entries > MAX_ENTRIES || depth > 32 || !entry.name || ['.','..'].includes(entry.name) || /[/\\]/.test(entry.name)) throw new Error('Invalid bundle entry');
    const path = parent + entry.name;
    const output = new ZipPassThrough(path + (entry.isDirectory ? '/' : ''));
    if (entry.isDirectory) {
      output.attrs = 0x10;
      zip.add(output); output.push(new Uint8Array(),true);
      const reader = entry.createReader();
      while (true) {
        const children = await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
        if (!children.length) break;
        for (const child of children) await visit(child,path+'/',depth+1);
      }
    } else {
      const file = await new Promise((resolve,reject)=>entry.file(resolve,reject));
      size += file.size;
      if (size > budget) throw new Error('Package too large to prepare in memory');
      zip.add(output);
      for await (const chunk of file.stream()) output.push(chunk);
      output.push(new Uint8Array(),true);
    }
  }
  await visit(root,'',0);
  zip.end();
  return new File(parts,root.name+'.zip',{type:'application/zip'});
}
