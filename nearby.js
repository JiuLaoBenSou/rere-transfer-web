import { apiURL } from './app-config.js?v=streamhash2';
import { deviceKind } from './device-profile.js?v=streamhash2';

const HIDE = 'rere-hide-nearby-v1';
const FAST_POLL_MS = 600;
const STARTUP_BURST_MS = 1800;
const PAIRING_BURST_MS = 5000;
const UPDATE_RETRY_MS = 15000;

export class NearbyClient {
  constructor(profile, onUpdate) {
    this.profile = profile;
    this.onUpdate = onUpdate;
    this.token = crypto.randomUUID().replaceAll('-', '');
    this.active = false;
    this.autoConnect = true;
    this.snapshots = [];
    this.fastUntil = 0;
    this.sawAvailablePeer = false;
    this.nextUpdateAttempt = 0;
    try {
      this.hidden = profile.storage?.getItem(HIDE) === '1';
      profile.storage?.removeItem('rere-remembered-devices-v1');
      profile.storage?.removeItem('rere-remembered-browser-v1');
    } catch {}
  }
  async request(action, fields = {}, options = {}) {
    const response = await fetch(apiURL('/api/nearby'), {
      method:'POST',
      headers:{'Content-Type':'application/json', Authorization:'Bearer '+this.token},
      body:JSON.stringify({action, kind:deviceKind(), visible:!this.hidden,
        ...(action==='snapshot'?{browser:this.profile.id, alias:this.profile.alias, autoConnect:this.autoConnect&&!this.pairing}:{}), ...fields}),
      ...(options.keepalive?{keepalive:true}:{signal:AbortSignal.timeout(8000)})
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }
  async setHidden(hidden) {
    this.hidden = hidden;
    if (hidden) this.closeUpdates();
    try { this.profile.storage?.setItem(HIDE, hidden?'1':'0'); } catch {}
    this.onUpdate();
    if (hidden) {
      await Promise.resolve(this.pending);
      if (this.hidden) await this.request('leave').catch(()=>{});
    }
    this.refresh();
  }
  start() {
    if (this.active) return;
    this.active = true;
    this.fastUntil = performance.now() + STARTUP_BURST_MS;
    this.sawAvailablePeer = false;
    this.refresh();
  }
  resumeDiscovery() {
    this.autoConnect = true;
    this.pairing = false;
    this.snapshots = [];
    this.sawAvailablePeer = false;
    this.fastUntil = performance.now() + PAIRING_BURST_MS;
    this.nextUpdateAttempt = 0;
    if (this.pending) this.refreshQueued = true;
    else this.refresh();
  }
  stop() {
    if (!this.active) return;
    this.active = false;
    this.closeUpdates();
    clearTimeout(this.timer);
    return Promise.resolve(this.pending).then(()=>{if(!this.active) return this.request('leave',{}, {keepalive:true});}).catch(()=>{});
  }
  closeUpdates() {
    const socket = this.updates;
    this.updates = undefined;
    this.refreshQueued = false;
    socket?.close();
  }
  watchUpdates() {
    if (!this.autoConnect || this.hidden || this.pairing) return this.closeUpdates();
    if (this.updates || performance.now() < this.nextUpdateAttempt || !this.snapshots.some(scope => scope.scope === 'nearby')) return;
    this.nextUpdateAttempt = performance.now() + UPDATE_RETRY_MS;
    const url = new URL(apiURL('/api/nearby/updates'));
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    let socket;
    try { socket = new WebSocket(url,['warmdrop-nearby-v1',this.token]); }
    catch { return; }
    this.updates = socket;
    const refresh = () => {
      if (this.updates !== socket || !this.active || !this.autoConnect || this.hidden || this.pairing) return;
      if (this.pending) this.refreshQueued = true;
      else this.refresh();
    };
    // A change can happen between the first snapshot and the subscription opening.
    socket.onopen = refresh;
    socket.onmessage = event => { if (event.data === 'refresh') refresh(); };
    socket.onclose = () => { if (this.updates === socket) this.updates = undefined; };
  }
  refresh() {
    if (!this.active || this.pending) return;
    clearTimeout(this.timer);
    this.pending = this.request('snapshot').then(result=>{
      if (!this.active) return;
      this.snapshots = result.snapshots;
      this.id = result.id;
      this.error = false;
      const available = this.snapshots.some(scope => scope.scope === 'nearby' && scope.peers.some(peer => peer.autoConnect));
      if (available && !this.sawAvailablePeer) this.fastUntil = performance.now() + PAIRING_BURST_MS;
      this.sawAvailablePeer = available;
      this.watchUpdates();
    }).catch(()=>{
      this.snapshots = [];
      this.error = true;
    }).finally(()=>{
      this.pending = null;
      if (!this.active) return;
      const fast = this.autoConnect && !this.hidden && !this.pairing && performance.now() < this.fastUntil;
      const interval = document.hidden || this.error ? 15000 : fast ? FAST_POLL_MS : 3000;
      const queued = this.refreshQueued && !this.error;
      this.refreshQueued = false;
      this.timer = setTimeout(()=>this.refresh(), queued ? 0 : interval);
      this.onUpdate();
    });
  }
}
