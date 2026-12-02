import { apiURL } from './app-config.js?v=nearby2';
import { deviceKind } from './device-profile.js?v=nearby2';

const STORE = 'rere-remembered-devices-v1';
const HIDE = 'rere-hide-nearby-v1';
const BROWSER = 'rere-remembered-browser-v1';
const KEY = /^[a-f0-9]{64}$/;
export const MAX_SAVED = 6;
const randomHex = size => Array.from(crypto.getRandomValues(new Uint8Array(size)), value => value.toString(16).padStart(2, '0')).join('');

export class NearbyClient {
  constructor(storage, onUpdate) {
    this.storage = storage; this.onUpdate = onUpdate;
    this.token = randomHex(16); this.contacts = new Map();
    this.active = false; this.snapshots = []; this.error = ''; this.suffix = ''; this.id = '';
    this.autoConnect = true;
    try {
      const values = JSON.parse(storage?.getItem(STORE) || '[]');
      for (const record of values.slice(0, MAX_SAVED)) if (typeof record?.key === 'string' && KEY.test(record.key) && typeof record.label === 'string') this.contacts.set(record.key, record);
      this.hidden = storage?.getItem(HIDE) === '1';
    } catch { this.hidden = false; }
  }
  browserMarker() {
    try {
      const existing = this.storage?.getItem(BROWSER);
      if (/^[a-f0-9]{32}$/.test(existing)) return existing;
      this.storage?.setItem(BROWSER, randomHex(16));
      return this.storage?.getItem(BROWSER);
    } catch { return undefined; }
  }
  async request(action, fields = {}, options = {}) {
    const remembered = action === 'snapshot' && this.contacts.size;
    const response = await fetch(apiURL('/api/nearby'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.token },
      body: JSON.stringify({ action, kind: deviceKind(), visible: !this.hidden, pairs: [...this.contacts.keys()], ...(remembered ? {browser:this.browserMarker(),autoConnect:this.autoConnect} : {}), ...fields }),
      ...(options.keepalive ? {keepalive:true} : {signal:AbortSignal.timeout(8000)}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }
  save(key, peer) {
    if (!KEY.test(key) || (!this.contacts.has(key) && this.contacts.size >= MAX_SAVED)) return false;
    this.browserMarker();
    this.contacts.set(key, { key, label: peer.label, kind: peer.kind, customName: peer.customName });
    this.persist(); return true;
  }
  persist() {
    try { this.storage?.setItem(STORE, JSON.stringify([...this.contacts.values()])); } catch {}
  }
  async forget(key) {
    if (!this.contacts.has(key)) return;
    this.contacts.delete(key); this.persist(); this.onUpdate();
    await Promise.resolve(this.pending);
    await this.request('leave', {pairs:[key], visible:false, onlyRemembered:true}).catch(() => {});
    this.refresh();
  }
  async setHidden(hidden) {
    this.hidden = hidden;
    try { this.storage?.setItem(HIDE, hidden ? '1' : '0'); } catch {}
    this.onUpdate();
    if (hidden) {
      await Promise.resolve(this.pending);
      if (this.hidden) await this.request('leave', {pairs:[]}).catch(() => {});
    }
    this.refresh();
  }
  start() { if (!this.active) { this.active = true; this.refresh(); } }
  stop() {
    if (!this.active) return;
    this.active = false; clearTimeout(this.timer); this.snapshots = []; this.onUpdate();
    // Serialize leave behind an existing heartbeat so it cannot re-register a page that entered a room.
    Promise.resolve(this.pending).then(() => { if (!this.active) return this.request('leave', {}, {keepalive:true}); }).catch(() => {});
  }
  refresh() {
    if (!this.active || this.pending) return;
    clearTimeout(this.timer);
    this.pending = this.request('snapshot').then(result => {
      if (!this.active) return;
      this.snapshots = Array.isArray(result.snapshots) ? result.snapshots : []; this.suffix = result.suffix; this.id = result.id; this.error = '';
    }).catch(error => {
      this.snapshots = []; this.error = error.message;
    }).finally(() => {
      this.pending = null;
      if (!this.active) return;
      this.timer = setTimeout(() => this.refresh(), document.hidden || this.error ? 15000 : 4500);
      this.onUpdate();
    });
  }
}

export class DeviceTrust {
  constructor(directory, send, onChange) {
    this.directory = directory; this.send = send; this.onChange = onChange;
    this.reset();
  }
  reset() { this.incoming = new Map(); this.outgoing = new Map(); this.saved = new Map(); }
  offer(peer) {
    if (this.directory.contacts.size >= MAX_SAVED || this.outgoing.has(peer)) return false;
    const key = randomHex(32);
    if (!this.send(peer, { type:'remember-offer', key })) return false;
    this.outgoing.set(peer, key); this.onChange(); return true;
  }
  receive(peer, data, detail) {
    if (!detail || typeof data?.key !== 'string' || !KEY.test(data.key)) return false;
    const { key } = data;
    if (data.type === 'remember-offer') {
      if (this.saved.get(peer) === key) this.send(peer, {type:'remember-accept', key});
      else if (this.directory.contacts.size < MAX_SAVED && !this.saved.has(peer)) {
        const crossed = this.outgoing.get(peer);
        if (!crossed || key < crossed) { this.outgoing.delete(peer); this.incoming.set(peer, key); }
      }
    } else if (['remember-accept', 'remember-decline'].includes(data.type)) {
      if (this.outgoing.get(peer) === key) {
        this.outgoing.delete(peer);
        if (data.type === 'remember-accept' && this.directory.save(key, detail)) this.saved.set(peer, key);
      }
    } else return false;
    this.onChange(); return true;
  }
  onOpen(peer) {
    const key = this.outgoing.get(peer);
    if (key) this.send(peer, {type:'remember-offer',key});
  }
  respond(peer, detail, accept) {
    const key = this.incoming.get(peer);
    if (!key || !detail || (accept && this.directory.contacts.size >= MAX_SAVED)) return false;
    if (!this.send(peer, {type:accept ? 'remember-accept' : 'remember-decline',key})) return false;
    this.incoming.delete(peer);
    if (accept && this.directory.save(key, detail)) this.saved.set(peer, key);
    this.onChange(); return true;
  }
}
