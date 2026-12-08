import { t } from './i18n.js?v=pair-dialog2';
import { useNativeDownload } from './native-file.js?v=streamhash2';

const ARCHIVE_NAME = 'WarmDrop-files.zip';

function button(text, id) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'quiet';
  node.id = id;
  node.textContent = t(text);
  return node;
}

function archiveFilename(value, used) {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || 'file';
  const name = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned) ? '_' + cleaned : cleaned;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  let candidate = name;
  for (let copy = 2; used.has(candidate.toLowerCase()); copy++) candidate = `${stem} (${copy})${extension}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

export class InboxActions {
  constructor({store, dropZone, previous, log}) {
    this.store = store;
    this.items = new Map();
    this.selected = new Set();
    this.desktop = window.warmdropDesktop;
    this.toolbar = document.createElement('div');
    this.toolbar.className = 'received-toolbar';
    this.selectAll = button('全选文件', 'select-received');
    this.download = button('下载所选文件', 'download-selected');
    this.feedback = document.createElement('span');
    this.feedback.role = 'status';
    this.toolbar.append(this.selectAll, this.download, this.feedback);
    dropZone.before(this.toolbar);
    this.selectAll.onclick = () => {
      const items = this.available();
      this.selected = items.every(item => this.selected.has(item.id)) ? new Set() : new Set(items.map(item => item.id));
      this.render();
    };
    this.download.onclick = () => void this.downloadSelected();
    previous.closest('details').addEventListener('toggle', () => this.render());
    this.enableMarquee(log);
    this.enableMarquee(previous);
    this.render();
  }

  add(row, title, link, {id, name, blob}) {
    const checkbox = document.createElement('input');
    checkbox.className = 'received-check';
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', `${t('选择文件')} · ${name}`);
    const label = document.createElement('label');
    label.className = 'received-select';
    label.append(checkbox);
    row.prepend(label);
    const item = {id, name, blob, row, checkbox, link};
    this.items.set(id, item);
    checkbox.onchange = () => {
      if (checkbox.checked) this.selected.add(id);
      else this.selected.delete(id);
      this.render();
    };
    if (this.desktop?.dragReceived) this.enableNativeDrag(item,title);
    this.render();
  }

  enableNativeDrag(item, title) {
    const {row,link} = item;
    row.dataset.nativeDrag = '';
    link.draggable = false;
    title.parentElement.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      const {pointerId,clientX,clientY} = event;
      let held = true, started = false;
      const stop = () => {
        held = false;
        row.removeEventListener('pointermove',move);
      };
      const move = async next => {
        if (next.pointerId !== pointerId || started || !(next.buttons & 1) || Math.hypot(next.clientX-clientX,next.clientY-clientY)<6) return;
        started = true;
        const url = URL.createObjectURL(item.blob);
        title.classList.add('preparing-drag');
        try {
          const ready = await this.desktop.prepareReceived(item.id,item.name,url);
          if (!this.items.has(item.id)) return;
          if (!ready) throw new Error('drag preparation failed');
          if (held && row.hasPointerCapture(pointerId)) {
            row.releasePointerCapture(pointerId);
            this.desktop.dragReceived(item.id);
          } else this.feedback.textContent = t('文件已准备好，请再拖一次。');
        } catch {
          if (this.items.has(item.id)) this.feedback.textContent = t('无法拖出文件，请使用下载。');
        } finally {
          URL.revokeObjectURL(url);
          title.classList.remove('preparing-drag');
        }
      };
      row.setPointerCapture(pointerId);
      row.addEventListener('pointermove',move);
      row.addEventListener('lostpointercapture',stop,{once:true});
      event.preventDefault();
    });
  }

  available() {
    return [...this.items.values()].filter(({row}) => row.isConnected && !row.closest('details:not([open])'));
  }

  render() {
    const items = this.available();
    const available = new Set(items.map(item => item.id));
    for (const id of this.selected) if (!available.has(id)) this.selected.delete(id);
    for (const item of this.items.values()) {
      item.checkbox.checked = this.selected.has(item.id);
      item.row.classList.toggle('file-selected', item.checkbox.checked);
    }
    this.toolbar.hidden = items.length === 0;
    this.selectAll.textContent = t(this.selected.size && this.selected.size === items.length ? '取消全选' : '全选文件');
    this.download.disabled = !this.selected.size || this.packing;
    if (!this.packing) this.feedback.textContent = this.selected.size ? t('已选 {{count}} 个文件', {count: this.selected.size}) : '';
  }

  enableMarquee(container) {
    container.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || event.target !== container || !this.available().length) return;
      // Keep the scrollbar and text selection on file names available.
      if (event.offsetX >= container.clientWidth || event.offsetY >= container.clientHeight) return;
      const {pointerId, clientX, clientY} = event;
      const initial = event.ctrlKey || event.metaKey || event.shiftKey ? new Set(this.selected) : new Set();
      const box = document.createElement('div');
      box.className = 'file-marquee';
      box.hidden = true;
      document.body.append(box);
      container.setPointerCapture(pointerId);
      const move = next => {
        if (next.pointerId !== pointerId || (box.hidden && Math.hypot(next.clientX-clientX, next.clientY-clientY) < 5)) return;
        const left = Math.min(clientX, next.clientX), right = Math.max(clientX, next.clientX);
        const top = Math.min(clientY, next.clientY), bottom = Math.max(clientY, next.clientY);
        Object.assign(box.style, {left:`${left}px`,top:`${top}px`,width:`${right-left}px`,height:`${bottom-top}px`});
        box.hidden = false;
        const viewport = container.getBoundingClientRect();
        this.selected = new Set(initial);
        for (const {id,row} of this.available()) {
          if (!container.contains(row)) continue;
          const rect = row.getBoundingClientRect();
          if (Math.max(left,rect.left,viewport.left) < Math.min(right,rect.right,viewport.right) &&
              Math.max(top,rect.top,viewport.top) < Math.min(bottom,rect.bottom,viewport.bottom)) this.selected.add(id);
        }
        this.render();
      };
      container.addEventListener('pointermove', move);
      container.addEventListener('lostpointercapture', () => {
        container.removeEventListener('pointermove', move);
        box.remove();
      }, {once:true});
      event.preventDefault();
    });
  }

  async downloadSelected() {
    const files = this.available().filter(item => this.selected.has(item.id));
    if (!files.length || this.packing) return;
    if (files.length === 1) { files[0].link.click(); return; }
    this.packing = true;
    this.render();
    this.feedback.textContent = t('正在打包…');
    let archive, destination, output, objectURL;
    let failed = false;
    try {
      const size = files.reduce((bytes,file) => bytes + file.blob.size, 0);
      if (size > 64 * 1024 ** 2 && typeof window.showSaveFilePicker === 'function' && !this.desktop) {
        destination = await window.showSaveFilePicker({suggestedName:ARCHIVE_NAME});
      }
      const {BlobReader, BlobWriter, ZipWriter} = await import('./vendor/zip-js/index-native.min.js?v=streamhash2');
      await this.store.ready;
      const key = files.map(file => file.id).join(',');
      if (!destination && this.archive?.key === key) archive = this.archive;
      if (!archive) {
        const directory = this.store.directory;
        if (!destination && directory) {
          archive = {key, name:`batch-${crypto.randomUUID()}.zip`};
          archive.handle = await directory.getFileHandle(archive.name,{create:true});
        }
        output = destination || archive?.handle ? await (destination || archive.handle).createWritable() : new BlobWriter('application/zip');
        const writer = new ZipWriter(output,{level:0,useWebWorkers:false});
        const used = new Set();
        for (const file of files) await writer.add(archiveFilename(file.name,used),new BlobReader(file.blob));
        const blob = await writer.close();
        if (destination) return;
        if (!archive) archive = {key, blob};
        if (this.archive?.name) await directory.removeEntry(this.archive.name).catch(()=>{});
        this.archive = archive;
      }
      const blob = archive.handle ? await archive.handle.getFile() : archive.blob;
      const link = document.createElement('a');
      objectURL = URL.createObjectURL(blob);
      link.href = objectURL;
      link.download = ARCHIVE_NAME;
      useNativeDownload(link,blob);
      link.click();
      const url = objectURL;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      failed = error.name !== 'AbortError';
      if (objectURL) URL.revokeObjectURL(objectURL);
      if (output?.abort) await output.abort().catch(()=>{});
      if (archive?.name && archive !== this.archive) await this.store.directory.removeEntry(archive.name).catch(()=>{});
    } finally {
      this.packing = false;
      this.render();
      if (failed) this.feedback.textContent = t('无法打包所选文件，请检查可用空间。');
    }
  }

  async clear() {
    this.items.clear();
    this.selected.clear();
    if (this.archive?.name) await this.store.directory.removeEntry(this.archive.name).catch(()=>{});
    this.archive = null;
    await this.desktop?.clearReceived?.();
    this.render();
  }
}
