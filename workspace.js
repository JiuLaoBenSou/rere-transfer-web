import {UsageReporter} from './usage.js?v=nearby2';
import {drawQR} from './vendor/reference/qr.js?v=nearby2';
import {t,initPage,getLanguage} from './i18n.js?v=nearby2';
// Codex / 2026-10-25. Local controller. File/text bytes use the DataChannel only.
import { TransferSession, MAX_FILE } from './transfer.js?v=nearby2';
import { TransferRate, formatRate } from './transfer-rate.js?v=nearby2';
import { ReceiverStore } from './receiver-store.js?v=nearby2';
import { RoomLink, CONNECTION_BUILD } from './room-link.js?v=nearby2';
import { GroupLink } from './group-link.js?v=nearby2';
import { RoomTransfers } from './room-transfers.js?v=nearby2';
import { createTransferMark } from './transfer-mark.js?v=nearby2';
import { apiURL, inviteURL, readInvite } from './app-config.js?v=nearby2';
import { deviceLabel, DeviceProfile } from './device-profile.js?v=nearby2';
import { RoomChat } from './room-chat.js?v=nearby2';
import { RoomFiles } from './room-files.js?v=nearby2';
import { randomId } from './id.js?v=nearby2';
import { imageType, imageAsPng, copyImage } from './image-preview.js?v=nearby2';
import { useNativeDownload, nativeImageCopyAvailable, copyNativeImage } from './native-file.js?v=nearby2';
import { NearbyClient, DeviceTrust, MAX_SAVED } from './nearby.js?v=nearby2';
initPage();
const $ = selector => document.querySelector(selector);
// Internal tools are opt-in; ordinary invitations never carry this flag.
const debugMode = new URL(location.href).searchParams.get('debug') === '1';
$('#copy-diagnostics').hidden = !debugMode;
const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
$('#qr-note').textContent = loopback ? t('当前二维码仅供本机预览，手机无法访问。') : t('用同一局域网下的手机扫码。请保持电脑上的页面打开。');
const store = new ReceiverStore();
const profile = new DeviceProfile();
const state = { room: null, link: null, session: null, chat: null, history: null, chatBusy: false, connected: false, busy: false, roomBusy: false, files: [], autoSendPending: false, urls: new Map(), receivedHashes: new Set(), qrUrl: null, stopQueue: false, remote: null, chatQueue: [], currentChat: null };
const nearby = new NearbyClient(profile.storage, renderNearby);
const trust = new DeviceTrust(nearby, (id, message) => state.chat?.sendControl(id, message), renderTrust);
const attempts = new Map();
const autoAttempts = new Map();
let nearbyAction = false, discoveryStatus = '', nearbyView = '', trustView = '';
window.canChangeLanguage = () => !state.busy && !state.session?.incoming;
const ROOM_CACHE = 'rere-room-v1';
const targets = new Set(), deviceResults = new Map(), knownPeers = new Set();
const sendRates = new Map(), receiveRates = new Map();
const previewUrls = new Set();
function renderRates() {
  $('#send-rates').replaceChildren(...[...sendRates.values()].map(entry => {
    const value = entry.meter.snapshot();
    return textElement('p', entry.name + ' · ' + (entry.active ? formatRate(value.rate) : t('本次均速 ') + formatRate(value.average)) +
      t(' · 传输 ') + value.elapsed.toFixed(1) + t(' 秒 · 准备 ') + entry.prepare.toFixed(1) + t(' 秒'), 'receipt');
  }));
  for (const [id, entry] of receiveRates) {
    const node = inboxNode(id)?.querySelector('p');
    if (node) node.textContent = t('正在接收 ') + formatBytes(entry.bytes) + ' / ' + formatBytes(entry.total) + ' · ' + formatRate(entry.meter.snapshot().rate);
  }
}
// Refresh while stalled too, so the last nonzero speed does not stay on screen.
setInterval(() => { if ([...sendRates.values()].some(entry => entry.active) || receiveRates.size) renderRates(); }, 500);
const roomPath = room => '/api/' + (room.group ? 'groups' : 'rooms') + '/' + room.roomId;
const themes = ['warm', 'minimal', 'studio', 'privacy', 'bold', 'ember'];
let transferMark;
const formatBytes = bytes => bytes === 0 ? t('0 字节') : bytes < 1024 ? bytes + t(' 字节') : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KiB' : bytes < 1073741824 ? (bytes / 1048576).toFixed(1) + ' MiB' : (bytes / 1073741824).toFixed(1) + ' GiB';
function setTheme(theme) {
  const value = theme === 'ghibli' ? 'ember' : themes.includes(theme) ? theme : 'ember';
  document.body.dataset.theme = value; $('#theme-select').value = value; transferMark?.refresh();
  const url = new URL(location.href); url.searchParams.set('theme', value); history.replaceState(history.state, '', url);
}
setTheme(new URL(location.href).searchParams.get('theme'));
transferMark = createTransferMark($('#transfer-mark'));
$('#theme-select').addEventListener('change', event => setTheme(event.target.value));
function error(message = '') { $('#room-error').textContent = t(message); $('#room-error').hidden = !message; }
function connection(label, connected = false, failed = false) {
  state.connected = connected; transferMark.setConnected(connected);
  $('#connection-label').textContent = label;
  $('#connection-label').classList.toggle('connected', connected); $('#connection-label').classList.toggle('failed', failed); controls();
}
let autoSendScheduled = false;
function reconnectNeeded() {
  if (!state.room) return false;
  if (!state.room.group) return !state.connected;
  return (state.link?.members || []).some(peer => {
    const edge = state.link.edges.get(peer.peerId);
    return !edge?.connected || (edge.room.chat && edge.chatChannel?.readyState !== 'open');
  });
}
function fileRecipientsReady() {
  if (!state.connected || !state.session) return false;
  // An unavailable peer must not hold up delivery to other selected devices.
  return !state.room?.group || [...targets].some(id => state.session.connected.includes(id));
}
function scheduleAutoSend() {
  if (!state.autoSendPending || state.busy || autoSendScheduled || !fileRecipientsReady()) return;
  autoSendScheduled = true;
  // Connection and capability callbacks can render repeatedly in the same turn.
  queueMicrotask(() => {
    autoSendScheduled = false;
    if (state.autoSendPending && !state.busy && fileRecipientsReady()) sendQueue();
  });
}
function controls() {
  $('#create-room').disabled = state.roomBusy || !!state.room;
  $('#join-form button').disabled = state.roomBusy || !!state.room; $('#join-link').disabled = state.roomBusy || !!state.room;
  $('#pair-form button').disabled = state.roomBusy || !!state.room; $('#pair-code').disabled = state.roomBusy || !!state.room;
  $('#refresh-pair-code').disabled = state.roomBusy;
  $('#retry-files').hidden = !state.files.some(item => ['failed', 'cancelled'].includes(item.status));
  $('#retry-files').disabled = !fileRecipientsReady() || state.busy;
  const chatReady = state.room?.group ? !!state.chat?.connected.length : state.connected && !state.busy;
  $('#send-text').disabled = !chatReady || !$('#text-draft').value.trim().length || state.chatQueue.length >= 20;
  $('#choose-file').disabled = $('#files').disabled = state.busy; $('#clear-files').disabled = state.busy;
  $('#cancel-send').hidden = !state.busy; $('#language-select').disabled = state.busy || !!state.session?.incoming;
  $('#reconnect').hidden = $('#reconnect').disabled = !reconnectNeeded();
  document.querySelectorAll('.device-row input').forEach(input => { input.disabled = state.busy; });
  const pending = state.files.some(item => item.status !== 'done');
  const selectedPeers = (state.link?.members || []).filter(peer => targets.has(peer.peerId));
  $('#file-recipients').textContent = selectedPeers.length ? selectedPeers.map(peer => peer.label).join(' · ') : t('请选择接收设备');
  $('#file-send-hint').hidden = !state.files.length || (state.busy && !state.room);
  $('#file-send-hint').textContent = state.busy ? t('文件传输中，可随时停止。')
    : pending && !state.autoSendPending ? t('未完成的文件请点击「重试未完成」。')
    : !state.room ? t('请先创建或加入房间；已选文件将在连接后自动发送。')
    : state.room.group && !targets.size ? t('请勾选接收设备；已选文件将在连接后自动发送。')
    : !fileRecipientsReady() ? t('等待所选设备连接；连接后自动发送已选文件。')
    : pending ? t('即将自动发送…') : '';
  if (!$('#file-send-hint').textContent) $('#file-send-hint').hidden = true;
  $('#text-send-hint').textContent = !chatReady ? (state.room ? t('等待连接…') : t('连接另一台设备，开始聊天。')) : t('Enter 发送 · Shift+Enter 换行');
  scheduleAutoSend();
}
async function api(route, { method = 'GET', data, auth = true, keepalive = false } = {}) {
  const response = await fetch(apiURL(route), { method, headers: { 'Content-Type': 'application/json', ...(auth && state.room ? { Authorization: 'Bearer ' + state.room.token } : {}) }, body: data === undefined ? undefined : JSON.stringify(data), keepalive });
  if (!response.ok) { const json = await response.json().catch(() => ({})); throw Object.assign(new Error(t(json.error) || t('连接服务暂时不可用，请重试。')), { status: response.status }); }
  return response;
}
function textElement(tag, text, className) { const node = document.createElement(tag); node.textContent = text; if (className) node.className = className; return node; }
function actionButton(label, handler, style = 'quiet') {
  const button = textElement('button', label, style); button.type = 'button'; button.addEventListener('click', handler); return button;
}
function discoveryName(peer) { return t(peer.kind) + ' · ' + peer.suffix; }
function beginDiscovery() { if (window.RTCPeerConnection && isSecureContext) nearby.start(); }
async function discoveryOperation(task) {
  if (nearbyAction || state.room || state.roomBusy) return;
  nearbyAction = true; discoveryStatus = '';
  renderNearby();
  try { await task(); }
  catch (failure) { discoveryStatus = t(failure.message); }
  finally { nearbyAction = false; renderNearby(); nearby.refresh(); }
}
function approveDiscovery(invite) {
  return discoveryOperation(() => roomAction(async () => {
    const { room } = await nearby.request('approve', { scope:invite.scope, requestId:invite.requestId, label:profile.joinData().label });
    await enter(room, invite.scope);
  }));
}
function joinDiscoveredRoom(invite) {
  return discoveryOperation(() => roomAction(async () => {
    const room = await (await api('/api/groups/' + invite.roomId + '/join', {method:'POST',data:profile.joinData(invite.roomId),auth:false})).json();
    await nearby.request('consume', {scope:invite.scope,requestId:invite.requestId}).catch(() => {});
    await enter(room, invite.scope);
  }));
}
function renderNearby() {
  const panel = $('#nearby-panel');
  panel.hidden = !nearby.active || !!state.room;
  if (panel.hidden) { nearbyView = ''; return; }
  const incoming = [], ready = [], rows = [], seen = new Set();
  const scopes = nearby.snapshots.filter(snapshot => snapshot.scope === 'nearby' ? !nearby.hidden : nearby.contacts.has(snapshot.scope));
  const currentScopes = new Map(scopes.map(snapshot => [snapshot.scope, snapshot]));
  for (const [key, contact] of nearby.contacts) {
    const peers = currentScopes.get(key)?.peers || [];
    const current = peers.find(peer=>peer.autoConnect) || peers[0];
    if (current) seen.add(current.id);
    rows.push({scope:key, name:deviceLabel(contact), peer:current});
  }
  for (const snapshot of scopes) {
    incoming.push(...snapshot.incoming.map(invite => ({scope:snapshot.scope,...invite})));
    ready.push(...snapshot.ready.map(invite => ({scope:snapshot.scope,...invite})));
    if (snapshot.scope === 'nearby' && !nearby.hidden) {
      for (const peer of snapshot.peers) if (!seen.has(peer.id)) rows.push({scope:'nearby',name:discoveryName(peer),peer});
    }
  }
  const old = Date.now() - 60000;
  for (const [id, at] of attempts) if (at < old) attempts.delete(id);
  const outgoing = scopes.flatMap(snapshot => snapshot.outgoing);
  const hasPendingRequest = outgoing.some(invite => ['waiting','preparing','ready'].includes(invite.state));
  const autoReady = nearby.autoConnect && !state.autoSendPending && !$('#pair-code').value.trim() && !$('#join-link').value.trim();
  if (!nearbyAction && !state.roomBusy) {
    const completed = ready.find(invite => !attempts.has(invite.requestId));
    const trusted = incoming.find(invite => nearby.contacts.has(invite.scope) && (!invite.automatic || autoReady) && !attempts.has(invite.requestId));
    if (completed || trusted) {
      const invite = completed || trusted;
      attempts.set(invite.requestId, Date.now());
      if (completed) joinDiscoveredRoom(invite); else approveDiscovery(invite);
      return;
    }
    if (autoReady && nearby.id && !hasPendingRequest && !incoming.length) {
      // Both devices poll. Only one side initiates, once per peer page visit.
      const target = rows.find(({scope,peer}) => {
        if (!nearby.contacts.has(scope) || !peer?.autoConnect || nearby.id >= peer.id) return false;
        const last = autoAttempts.get(scope);
        return last?.id !== peer.id || last.retryAt <= Date.now();
      });
      if (target) {
        autoAttempts.set(target.scope, {id:target.peer.id, retryAt:Date.now()+45000});
        discoveryOperation(() => nearby.request('invite', {scope:target.scope,target:target.peer.id,automatic:true}).catch(failure => {
          autoAttempts.set(target.scope, {id:target.peer.id, retryAt:Date.now()+10000});
          throw failure;
        }));
        return;
      }
    }
  }
  const busy = nearbyAction || state.roomBusy;
  const status = discoveryStatus || (outgoing.some(invite => ['waiting','preparing'].includes(invite.state)) ? t('等待对方接受…')
    : outgoing.some(invite => invite.state === 'declined') ? t('对方拒绝了连接请求。')
    : nearby.error || (!rows.length && nearby.suffix) ? t('如果找不到设备，可以扫码或输入配对码。') : '');
  const key = JSON.stringify([rows, incoming, outgoing, nearby.hidden, nearby.suffix, status, busy]);
  if (key === nearbyView) return;
  nearbyView = key;
  $('#nearby-self').textContent = nearby.suffix ? t('本机 ') + nearby.suffix : '';
  const visibility = $('#nearby-visibility');
  visibility.textContent = nearby.hidden ? t('开启附近发现') : t('关闭附近发现');
  visibility.setAttribute('aria-pressed', String(nearby.hidden));
  $('#nearby-status').textContent = status;
  $('#nearby-list').replaceChildren(...rows.map(({scope,name,peer}) => {
    const row = textElement('div', '', 'nearby-device');
    const connect = actionButton(name, () => discoveryOperation(async () => {
      await nearby.request('invite', { scope, target:peer.id });
    }), 'secondary nearby-connect');
    connect.disabled = !peer || busy || hasPendingRequest;
    if (peer) connect.dataset.nearby = scope === 'nearby' ? 'local' : 'remembered';
    row.append(connect);
    if (scope !== 'nearby') {
      row.append(textElement('small', peer ? t('已记住') : t('暂时离线')),
        actionButton(t('忘记设备'), () => nearby.forget(scope)));
    }
    return row;
  }));
  $('#nearby-incoming').replaceChildren(...incoming.map(invite => {
    const row = textElement('div', '', 'nearby-request');
    const name = nearby.contacts.has(invite.scope) ? deviceLabel(nearby.contacts.get(invite.scope)) : discoveryName(invite);
    const accept = actionButton(t('接受'), () => approveDiscovery(invite), 'primary');
    const reject = actionButton(t('拒绝'), () => discoveryOperation(() => nearby.request('decline', {scope:invite.scope,requestId:invite.requestId})));
    accept.disabled = reject.disabled = busy;
    row.append(textElement('span', t('{{device}} 请求连接', {device:name})), accept, reject);
    return row;
  }));
}
$('#nearby-visibility').addEventListener('click', () => nearby.setHidden(!nearby.hidden));
function rememberablePeers() {
  return (state.link?.members || []).filter(peer => peer.features?.includes('remember-v1') && state.chat?.connected.includes(peer.peerId));
}
function renderTrust() {
  const panel = $('#remember-panel');
  const peers = rememberablePeers().map(peer => ({peer, id:peer.peerId, saved:trust.saved.has(peer.peerId), incoming:trust.incoming.has(peer.peerId), outgoing:trust.outgoing.has(peer.peerId)}));
  const key = JSON.stringify([peers,nearby.contacts.size]);
  if (key === trustView) return;
  trustView = key; panel.hidden = !peers.length;
  panel.replaceChildren(...peers.map(({peer,id,saved,incoming,outgoing}) => {
    const row = textElement('div', '', 'nearby-device');
    const name = deviceLabel(peer);
    if (incoming) {
      const accept = actionButton(t('记住设备'), () => trust.respond(id, peer, true), 'secondary');
      accept.dataset.remember = 'accept';
      row.append(textElement('span', t('{{device}} 想记住这台设备', {device:name}) + ' · ' + t('下次两台设备打开首页，就会自动连接。')), accept, actionButton(t('忽略'), () => trust.respond(id, peer, false)));
    } else if (saved) row.append(textElement('small', t('已记住 {{device}}', {device:name})));
    else if (outgoing) row.append(textElement('small', t('等待对方同意记住设备…')));
    else if (nearby.contacts.size < MAX_SAVED) {
      const button = actionButton(t('记住 {{device}}', {device:name}), () => trust.offer(id));
      button.dataset.remember = 'offer'; row.append(button);
    }
    return row;
  }));
  panel.hidden = !panel.textContent.trim();
}
function updateConversation() { $('#chat-empty').hidden = !!$('#chat-log').childElementCount; }
function keepConversationAtEnd() {
  const log = $('#chat-log');
  const following = log.scrollHeight - log.clientHeight - log.scrollTop < 48;
  return () => { if (following) log.scrollTop = log.scrollHeight; };
}
function addToConversation(item, at = Date.now(), id = '', follow = false) {
  const log = $('#chat-log');
  const nearEnd = log.scrollHeight - log.clientHeight - log.scrollTop < 48;
  item.dataset.at = at; item.dataset.message = id;
  const later = [...log.children].find(node => Number(node.dataset.at) > at || (Number(node.dataset.at) === at && node.dataset.message > id));
  log.insertBefore(item, later || null);
  // Keep all download and retry controls available, even in long conversations.
  const messages = log.querySelectorAll('[data-kind="text"]');
  if (messages.length > 200) messages[0].remove();
  updateConversation();
  if (follow || nearEnd) log.scrollTop = log.scrollHeight;
}
function renderFiles() {
  const follow = keepConversationAtEnd();
  $('#file-list').replaceChildren();
  const labels = { pending: t('待发送'), sending: t('发送中'), done: t('已接收 ✓'), failed: t('未完成'), cancelled: t('已停止') };
  for (const item of state.files) {
    const li = document.createElement('li'); li.dataset.status = item.status;
    const title = textElement('span', item.file.name); title.title = item.reason || item.file.name;
    li.append(title, textElement('span', formatBytes(item.file.size) + ' · ' + labels[item.status], 'file-state')); $('#file-list').append(li);
  }
  const done = state.files.filter(item => item.status === 'done').length;
  $('#queue-summary').textContent = state.files.length > 1 ? done + ' / ' + state.files.length + t(' 个文件已接收') : '';
  $('#file-actions').hidden = !state.files.some(item => item.status !== 'done'); controls();
  follow();
}
function selected(files) {
  if (state.busy) return;
  const list = Array.from(files);
  if (list.length > 20) { error(t('一次最多选择 20 个文件。')); return; }
  if (list.some(file => file.size > MAX_FILE)) { error(t('单文件超过本版 2 GiB 上限，请选择较小的文件。')); return; }
  const batch = $('#file-panel');
  const sent = [...$('#file-list').children].filter(node => node.dataset.status === 'done');
  if (sent.length && batch.parentElement === $('#chat-log')) {
    const archive = textElement('article', '', batch.className);
    archive.dataset.at = batch.dataset.at; archive.dataset.message = batch.dataset.message;
    const entries = textElement('ul', '', 'file-list'); entries.append(...sent);
    archive.append(textElement('div', t('我'), 'chat-meta'), entries); batch.before(archive);
  }
  $('#transfer-staging').append(batch);
  $('.send-feedback').hidden = true; $('#send-status').textContent = ''; $('#send-progress').value = 0;
  error(); state.files = list.map(file => ({ file, status: 'pending' })); state.autoSendPending = list.length > 0; renderFiles();
  if (list.length) addToConversation(batch, Date.now(), '', true);
  else updateConversation();
}
$('#choose-file').addEventListener('click', () => $('#files').click());
$('#files').addEventListener('change', () => {
  const files = Array.from($('#files').files);
  // Native pickers otherwise omit change when the identical file is selected again.
  $('#files').value = ''; selected(files);
});
$('#clear-files').addEventListener('click', () => { $('#files').value = ''; selected([]); });
const dropZone = $('#drop-zone');
for (const type of ['dragenter', 'dragover']) dropZone.addEventListener(type, event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = state.busy ? 'none' : 'copy';
  if (!state.busy) dropZone.classList.add('drag-over');
});
dropZone.addEventListener('dragleave', event => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('drag-over');
});
dropZone.addEventListener('drop', event => {
  dropZone.classList.remove('drag-over');
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault(); selected(event.dataTransfer.files);
});
$('#text-draft').addEventListener('input', () => { $('#text-count').textContent = $('#text-draft').value.length.toLocaleString('zh-CN') + ' / 20,000'; controls(); });
$('#text-draft').addEventListener('keydown', event => { if (!event.isComposing && event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $('#send-text').click(); } });
function sendStatus(message) {
  const follow = keepConversationAtEnd();
  $('.send-feedback').hidden = false; $('#send-status').textContent = message;
  if (!message.startsWith(t('正在发送 '))) { transferMark.reset(); $('#send-progress').hidden = true; }
  follow();
}
async function sending(task) {
  if (!state.connected || !state.session || state.busy) return;
  const session = state.session; state.busy = true; state.stopQueue = false; controls(); $('#send-progress').value = 0; $('#send-progress').hidden = true;
  try { await task(session); } catch (e) { sendStatus(e.message); $('#send-progress').hidden = true; }
  finally { state.busy = false; renderFiles(); pumpChat(); }
}
function sendQueue() {
  if (state.busy || !fileRecipientsReady()) return;
  // One selection authorizes one attempt; errors and cancellation require retry.
  state.autoSendPending = false;
  const recipients = [...targets];
  sending(async session => {
    for (const item of state.files) {
      if (item.status === 'done') continue;
      if (state.stopQueue) break;
      sendRates.clear(); renderRates(); item.status = 'sending'; item.reason = ''; renderFiles();
      try {
        if (state.room?.group) { item.delivered ||= new Set(); await session.sendFile(item.file, recipients, item.delivered); }
        else await session.sendFile(item.file);
        item.status = 'done';
      }
      catch (e) { item.status = state.stopQueue ? 'cancelled' : 'failed'; item.reason = e.message; renderFiles(); throw e; }
      renderFiles();
    }
    sendStatus(state.stopQueue ? t('发送队列已停止。未完成的文件可再次发送。') : t('队列发送完成，对方已接收并校验。'));
  });
}
$('#retry-files').addEventListener('click', sendQueue);
function chatBubble(text, mine = false, sender = t('对方'), message = {}) {
  const item = document.createElement('article'); item.className = 'chat-message ' + (mine ? 'chat-mine' : 'chat-remote');
  item.dataset.kind = 'text';
  const at = message.at || Date.now();
  const meta = textElement('div', mine ? t('我') : sender, 'chat-meta');
  const time = textElement('time', new Date(at).toLocaleTimeString(getLanguage(), { hour: '2-digit', minute: '2-digit' })); meta.append(time);
  item.append(meta, textElement('pre', text, 'received-text'));
  if (mine && !message.historical) item.append(textElement('span', t('等待发送'), 'chat-status'));
  else { const copy = textElement('button', t('复制文字'), 'quiet'); copy.addEventListener('click', () => copyText(text, copy)); item.append(copy); }
  if (message.historical) item.append(textElement('span', t('历史消息'), 'chat-history-label'));
  addToConversation(item, at, message.id || '', mine && !message.historical);
  return item;
}
async function pumpChat() {
  const session = state.room?.group ? state.chat : state.session;
  if (state.chatBusy || !session || !(state.room?.group ? state.chat.connected.length : state.connected && !state.busy) || !state.chatQueue.length) return;
  const message = state.chatQueue.shift();
  state.chatBusy = !state.room?.group; state.currentChat = message; controls(); message.node.querySelector('.chat-status').textContent = t('发送中…');
  try { const result = await session.sendText(message.text, message); message.node.querySelector('.chat-status').textContent = result?.total ? (result.delivered === undefined || result.delivered === result.total ? t('已送达 ') + result.total + t(' 台设备') : t('已送达 ') + result.delivered + ' / ' + result.total + t(' 台 · 未送达：') + result.missing.join('、')) : t('已送达'); }
  catch (error) { message.node.querySelector('.chat-status').textContent = t('未送达 · ') + error.message; }
  finally { if (state.chat === session || state.session === session) { state.chatBusy = false; state.currentChat = null; controls(); pumpChat(); } }
}
$('#send-text').addEventListener('click', () => {
  const text = $('#text-draft').value; if ($('#send-text').disabled || !text.trim() || state.chatQueue.length >= 20) return;
  const message = {text,id:randomId(),at:Date.now()}; message.node = chatBubble(text,true,t('我'),message);
  state.chatQueue.push(message); $('#text-draft').value = ''; $('#text-draft').dispatchEvent(new Event('input')); pumpChat(); $('#text-draft').focus();
});
$('#cancel-send').addEventListener('click', () => { state.stopQueue = true; state.session?.cancel(); });
function inboxNode(id) { return document.getElementById('received-' + id); }
const fileNotice = $('#file-unread');
let noticedFile;
function renderRoomFiles() {
  const files = state.history?.list() || [];
  $('#room-files').hidden = !files.length && !document.querySelector('.received-item');
  $('#room-files-note').hidden = !files.length;
  $('#room-file-list').replaceChildren(...files.map(file=>{
    const row=textElement('article','','room-file');row.dataset.file=file.id;
    const author=file.from===state.room?.peerId?deviceLabel(state.room):state.link?.members.find(peer=>peer.peerId===file.from)?.label;
    const detail=document.createElement('div');detail.append(textElement('strong',file.name),textElement('p',formatBytes(file.size)+' · '+(author||file.label||t('房间设备'))));row.append(detail);
    if(file.local)row.append(textElement('span',t('已在本机'),'room-file-status'));
    else if(!file.available)row.append(textElement('span',t('持有设备已离线'),'room-file-status'));
    else {const button=textElement('button',file.pending?t('接收中…'):t('接收文件'),'secondary');button.disabled=file.pending;button.addEventListener('click',()=>{try{state.history.request(file.id);}catch{error(t('文件暂不可用，请等待持有设备重新连接。'));}});row.append(button);}
    if(file.error)detail.append(textElement('p',file.error==='busy'?t('对方正在传输，请稍后重试。'):t('接收未完成，可以重试。')));
    return row;
  }));
}
async function serveRoomFile(file, peerId) {
  if(state.busy||!file||!state.session?.connected.includes(peerId))throw Error('busy');
  const session=state.session;state.busy=true;controls();
  try{await session.sendFile(file,[peerId]);}
  finally{if(state.session===session){state.busy=false;controls();pumpChat();}}
}
const receivingHashes=new Map();
const fileVisibility = new IntersectionObserver(entries => {
  if (entries.some(entry => entry.target === noticedFile && entry.isIntersecting)) fileNotice.hidden = true;
}, { threshold: .25 });
function notifyInbox(item, message) {
  fileVisibility.disconnect();
  noticedFile = item;
  fileNotice.textContent = message;
  fileNotice.hidden = false;
  fileVisibility.observe(item);
}
fileNotice.addEventListener('click', () => {
  if (!noticedFile?.isConnected) return;
  noticedFile.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  noticedFile.focus({ preventScroll: true });
  fileNotice.hidden = true;
});
function newInboxItem(id) {
  const item = textElement('article', '', 'chat-message chat-remote file-bubble received-item');
  item.id = 'received-' + id; item.tabIndex = -1;
  $('#clear-inbox').hidden = false; addToConversation(item, Date.now(), id); renderRoomFiles();
  return item;
}
async function showReceivedImage(item, result, download) {
  const type = await imageType(result.blob);
  if (!type || !item.isConnected || !state.urls.has(result.id)) return;
  const blob = result.blob.slice(0, result.blob.size, type);
  const url = URL.createObjectURL(blob);
  previewUrls.add(url);
  const card = textElement('div', '', 'image-attachment');
  const picture = document.createElement('img');
  picture.alt = result.name; picture.loading = 'lazy'; picture.decoding = 'async';
  const preview = textElement('button', '', 'image-preview'); preview.type = 'button';
  preview.setAttribute('aria-label', t('查看图片') + ' · ' + result.name);
  preview.append(picture);
  preview.addEventListener('click', () => {
    $('#image-dialog img').src = url; $('#image-dialog img').alt = result.name;
    $('#image-dialog h2').textContent = result.name;
    $('#image-dialog').showModal();
  });
  const actions = textElement('div', '', 'image-actions');
  const copy = textElement('button', t('复制图片'), 'secondary copy-image');
  const feedback = textElement('span', '', 'image-feedback'); feedback.setAttribute('role', 'status');
  copy.hidden = !nativeImageCopyAvailable() && (!navigator.clipboard?.write || !window.ClipboardItem);
  copy.addEventListener('click', async () => {
    copy.disabled = true;
    try {
      if (nativeImageCopyAvailable()) await copyNativeImage(await imageAsPng(picture, blob));
      else await copyImage(picture, blob);
      feedback.textContent = t('已复制');
    }
    catch { feedback.textContent = t('无法复制图片，请下载原图。'); }
    finally { copy.disabled = false; }
  });
  const follow = keepConversationAtEnd();
  actions.append(copy, feedback);
  download.before(card); actions.insertBefore(download, feedback); card.append(preview, actions);
  picture.addEventListener('error', () => {
    card.before(download); card.remove(); previewUrls.delete(url); URL.revokeObjectURL(url);
  }, { once: true });
  picture.src = url;
  follow();
}
$('#image-dialog').addEventListener('close', () => $('#image-dialog img').removeAttribute('src'));
function releasePreviews() {
  $('#image-dialog').close();
  for (const url of previewUrls) URL.revokeObjectURL(url);
  previewUrls.clear();
}
function onOffer(meta, receivingSession = state.session, peer) {
  if (meta.kind === 'text') return;
  receivingHashes.set(meta.id,meta.hash);state.history?.receiving(meta.hash);
  const follow = keepConversationAtEnd();
  const session = receivingSession, item = newInboxItem(meta.id);
  item.append(textElement('div', peer?.label || t('对方'), 'chat-meta'), textElement('h3', meta.name), textElement('p', formatBytes(meta.size) + t(' · 正在自动接收…')));
  const stop = textElement('button', t('停止接收'), 'quiet stop-receive');
  stop.addEventListener('click', () => { if (session.incoming?.id === meta.id) session.failIncoming(t('你已停止接收。')); }); item.append(stop);
  follow(); notifyInbox(item, t('正在接收文件'));
}
function onReceived(result) {
  const receivedRate = receiveRates.get(result.id)?.meter.finish(); receiveRates.delete(result.id);
  $('#resume-note').textContent = '';
  if (result.kind === 'text') {
    chatBubble(result.text, false, result.sender || t('对方'));
    result.release().catch(error => error.message);
    capacity(); return;
  }
  const follow = keepConversationAtEnd();
  transferMark.reset(); const item = inboxNode(result.id) || newInboxItem(result.id); item.replaceChildren();
  item.append(textElement('div', result.sender || t('对方'), 'chat-meta'), textElement('h3', result.name));
  receivingHashes.delete(result.id);state.receivedHashes.add(result.hash);
  state.history?.addLocal({id:result.hash,name:result.name,size:result.size,from:result.senderId||state.room.peerId,label:result.sender||deviceLabel(state.room),at:Date.now()},result.blob);
  const url = URL.createObjectURL(result.blob); state.urls.set(result.id, url);
  const link = textElement('a', t('下载文件'), 'button primary download-file'); link.href = url; link.download = result.name;
  useNativeDownload(link, result.blob); item.append(link);
  item.append(textElement('p', formatBytes(result.size) + t(' · SHA-256 已校验') + (receivedRate ? t(' · 平均 ') + formatRate(receivedRate.average) + ' · ' + receivedRate.elapsed.toFixed(1) + t(' 秒') : ''), 'receipt')); capacity();
  showReceivedImage(item, result, link).catch(() => {});
  follow(); notifyInbox(item, t('收到文件'));
}
function capacity() {
  $('#capacity-note').textContent = t('本机接收：') + (store.mode === 'disk' ? t('临时磁盘模式') : t('内存模式')) + t(' · 单文件最多 ') + formatBytes(store.maxFile) + t(' · 已接收文件 ') + formatBytes(store.retained) + ' / ' + formatBytes(store.maxInbox) + t('，最多 20 条。') + (state.remote ? t(' 对方单文件上限 ') + formatBytes(state.remote.maxFile) + '。' : '');
}
store.ready.then(capacity);
async function clearInbox() {
  if (state.busy) { error(t('请等待当前内容发送结束。')); return; }
  if (state.session?.incoming) { error(t('请先完成或停止正在接收的内容。')); return; }
  $('#clear-inbox').disabled = true;
  try {
    for (const url of state.urls.values()) URL.revokeObjectURL(url); state.urls.clear();
    releasePreviews();
    await store.clear(); state.session?.receipts.clear();
    for(const id of state.receivedHashes)state.history?.dropLocal(id);state.receivedHashes.clear();
    document.querySelectorAll('.received-item').forEach(item => item.remove());
    updateConversation(); renderRoomFiles(); $('#clear-inbox').hidden = true; fileNotice.hidden = true; fileVisibility.disconnect(); capacity();
  } catch (e) { error(t('临时存储清理失败：') + e.message); }
  finally { $('#clear-inbox').disabled = false; }
}
$('#clear-inbox').addEventListener('click', clearInbox);
function createSession(peer) {
  const roomIdentity=state.room;
  let sendEntry, prepareStarted = 0, prepareSeconds = 0;
  const session = new TransferSession(null, {
    onOffer: meta => {if(state.room===roomIdentity)onOffer(meta, session, peer);}, onReceived: result => { if(state.room!==roomIdentity){result.release().catch(()=>{});return;}if(result.kind==='file')state.usage?.fileReceived(result.id); onReceived(peer ? { ...result, sender: peer.label, senderId:peer.peerId } : result); queueMicrotask(controls); }, onSendStatus: sendStatus,
    onLocalCapabilities: capacity, onRemoteCapabilities: value => { if (peer) renderDevices(); else state.remote = value; capacity(); },
    onPrepareStart: () => { prepareStarted = performance.now(); prepareSeconds = 0; sendEntry = null; },
    onPrepareProgress: (bytes, total) => { prepareSeconds = (performance.now() - prepareStarted) / 1000; sendStatus(t('正在准备校验 ') + Math.round(bytes / total * 100) + '%…'); },
    onSendStart: ({ id, offset }) => {
      if (sendEntry) sendEntry.meter.rebase(offset);
      else { sendEntry = { meter: new TransferRate(offset), name: peer?.label || t('对方'), prepare: prepareSeconds, active: true }; sendRates.set(id, sendEntry); }
      renderRates();
    },
    onSendFinished: () => { if (sendEntry) { sendEntry.active = false; sendEntry.meter.finish(); renderRates(); } },
    onSendProgress: (bytes, total) => { sendEntry?.meter.update(bytes); $('#send-progress').hidden = false; $('#send-progress').value = total ? bytes / total * 100 : 100; sendStatus(t('正在发送 ') + formatBytes(bytes) + ' / ' + formatBytes(total)); transferMark.setProgress(total ? bytes / total : 1, 'send'); },
    onReceiveStart: ({ id, offset, size }) => { $('#language-select').disabled = true; const entry = receiveRates.get(id); if (entry) { entry.meter.rebase(offset); entry.bytes = offset; } else receiveRates.set(id, { meter: new TransferRate(offset), bytes: offset, total: size }); },
    onReceiveProgress: (id, bytes, total) => { const entry = receiveRates.get(id); if (entry) { entry.meter.update(bytes); entry.bytes = bytes; } transferMark.setProgress(total ? bytes / total : 1, 'receive'); },
    onPaused: () => { $('#resume-note').textContent = t('连接暂时中断，页面仍在等待续接。请保持双方页面打开。'); },
    onResumed: ({ offset }) => { $('#resume-note').textContent = t('已恢复连接，从 ') + formatBytes(offset) + t(' 继续。'); },
    onReceiveError: (id, reason) => { const hash=receivingHashes.get(id);if(hash)state.history?.finish(hash,'failed');receivingHashes.delete(id);receiveRates.delete(id); queueMicrotask(controls); transferMark.reset(); const item = inboxNode(id); if (item) { item.querySelector('.actions')?.remove(); item.querySelector('.stop-receive')?.remove(); const p = item.querySelector('p'); if (p) p.textContent = reason; } capacity(); },
  }, { store, autoAccept: true });
  return session;
}
function renderDevices(peers = state.link?.members || [], edges = state.link?.edges || new Map()) {
  if (!state.room?.group) return;
  $('#devices-panel').hidden = !peers.length; $('#self-device').textContent = deviceLabel(state.room) + ' · ' + (state.room.kind || t('浏览器')) + t('（本机）');
  $('#device-count').textContent = (peers.length + 1) + t(' / 6 台设备');
  const live = new Set(peers.map(p => p.peerId)); for (const id of targets) if (!live.has(id)) targets.delete(id);
  const expanded = new Set([...$('#device-list').querySelectorAll('details[open]')].map(node => node.dataset.peer));
  $('#device-list').replaceChildren();
  for (const peer of peers) {
    const edge = edges.get(peer.peerId), ready = !!edge?.connected;
    if(ready)state.usage?.connection(peer.peerId);
    const label = document.createElement('label'); label.className = 'device-row'; label.dataset.peer = peer.peerId;
    const input = document.createElement('input'); input.type = 'checkbox'; input.checked = targets.has(peer.peerId); input.disabled = state.busy;
    input.setAttribute('aria-label', t('文件发给') + peer.label);
    input.addEventListener('change', () => { if (input.checked) targets.add(peer.peerId); else targets.delete(peer.peerId); controls(); });
    const detail = textElement('span', deviceResults.get(peer.peerId) || (ready ? t('已直连') : edge?.blocked ? t('未连通 · 可重新连接') : !peer.online ? t('暂时离线 · 等待恢复') : edge?.failedPeer===edge?.pc && edge?.pc ? t('连接失败 · 正在重试') : t('正在直连…')), 'device-status');
    const remote = state.session?.sessions.get(peer.peerId)?.session.remote;
    if (remote) detail.textContent += t(' · 单文件 ') + formatBytes(remote.maxFile);
    label.append(input, textElement('span', peer.label + ' · ' + (peer.kind || t('浏览器'))), detail); $('#device-list').append(label);
    if (debugMode && ((!ready && edge) || edge?.lastError)) {
      const info = document.createElement('details'); info.className = 'peer-diagnostics';
      info.dataset.peer = peer.peerId; info.open = expanded.has(peer.peerId);
      info.append(textElement('summary', peer.label + t(' 的连接诊断')));
      const d = edge.diagnostics || {};
      info.append(textElement('p', t('本机 ') + (state.room.kind || t('浏览器')) + ' → ' + (peer.kind || t('浏览器')) + ' · ICE ' + (d.ice || t('等待')) + t(' · 地址探测 ') + (d.gathering || t('等待')) + t(' · 候选 ') + (d.local ?? t('未知')) + ' / ' + (d.remote ?? t('未知'))));
      info.append(textElement('p', edge.lastError || t('未建立直连。网络隔离或防火墙可能阻止连接；文字可经房间内已连接设备送达，文件需要双方直连。')));
      $('#device-list').append(info);
    }
  }
  const connected = peers.filter(peer => edges.get(peer.peerId)?.connected).length;
  const blocked = peers.length > 0 && peers.every(peer => edges.get(peer.peerId)?.blocked || !peer.online);
  const retrying = peers.some(peer=>{const edge=edges.get(peer.peerId);return edge?.pc&&edge.failedPeer===edge.pc;});
  connection(connected ? t('已直连 {{count}} 台设备', {count:connected}) : blocked ? t('直连未成功') : retrying ? t('正在重新连接…') : peers.length ? t('正在直连…') : t('等待设备加入'), connected > 0, !connected && blocked);
  $('#connection-detail').textContent = '';
  if (!connected && peers.length && [...edges.values()].some(edge => edge.blocked)) $('#signal-note').textContent = t('暂时未能连接，请稍后重试。');
}
async function enter(room, nearbyScope) {
  profile.remember(room); document.body.classList.add('has-room');
  const resumeId = globalThis.crypto.randomUUID?.() || String(Date.now()) + Math.random();
  try { sessionStorage.setItem(ROOM_CACHE, JSON.stringify({ room, resumeId })); } catch {}
  const pageUrl = new URL(location.href); pageUrl.searchParams.delete('group'); pageUrl.searchParams.delete('room'); pageUrl.hash = (room.group ? 'group=' : 'room=') + room.roomId; history.replaceState({ rereResume: resumeId }, '', pageUrl);
  state.room = room; state.usage = new UsageReporter(room); state.remote = null;
  nearby.stop(); trust.reset();
  targets.clear(); deviceResults.clear(); knownPeers.clear();
  $('#previous-files').append(...$('#chat-log').querySelectorAll('.received-item:has(.download-file)'));
  $('#transfer-staging').append($('#file-panel'));
  $('#chat-log').replaceChildren(); updateConversation();
  fileVisibility.disconnect(); fileNotice.hidden = true; $('#room-files').open = false;
  $('#clear-inbox').hidden = !$('#previous-files').childElementCount;
  $('#devices-panel').open = false;
  if (state.files.some(item => item.status === 'pending')) addToConversation($('#file-panel'));
  else selected([]);
  state.history = room.group ? new RoomFiles(room.peerId,{send:(id,data)=>state.chat?.sendControl(id,data),serve:(file,id)=>{if(state.room!==room)throw Error('room-ended');return serveRoomFile(file,id);},onChange:renderRoomFiles}) : null;
  state.session = room.group ? new RoomTransfers((id, result) => { if(state.room===room){deviceResults.set(id, result); renderDevices();} },(file,receipt)=>{if(state.room===room&&receipt?.hash)state.history?.addLocal({id:receipt.hash,name:file.name,size:file.size,from:room.peerId,label:deviceLabel(state.room),at:Date.now()},file);}) : createSession();
  state.chat = room.group ? new RoomChat(room.peerId, {
    selfLabel:()=>deviceLabel(state.room),
    onMessage: message => { const peer = state.link?.members.find(p => p.peerId === message.from); chatBubble(message.text, message.from===room.peerId, peer?.label || message.label || t('房间设备'),message); },
    onPeerOpen:id=>{
      state.history?.connect(id);
      if (nearby.contacts.has(nearbyScope) && !trust.saved.size) trust.saved.set(id, nearbyScope);
      trust.onOpen(id);
    },
    onPeerClose:id=>state.history?.disconnect(id),
    onControl:(id,data)=>{
      const peer = state.link?.members.find(p => p.peerId === id && p.features?.includes('remember-v1'));
      if (!trust.receive(id,data,peer)) state.history?.receive(id,data);
    },
    onChange: () => { controls(); pumpChat(); renderTrust(); },
  }) : null;
  $('#join-link').value = '';
  $('#active-room-status').append($('#connection-label'));
  $('#invite-options').open = true;
  $('#room-details').hidden = false; $('#invite-link').value = inviteURL(room, document.body.dataset.theme);
  $('#leave-room').textContent = room.group && room.role === 'host' ? t('结束房间') : t('退出房间');
  $('#resume-note').textContent = ''; $('#signal-note').textContent = '';
  $('#pair-code').value = '';
  connection(room.role === 'host' ? t('等待另一台设备') : t('正在直连…'));
  if (room.group) state.link = new GroupLink(room, {
    onSelf: self => { Object.assign(state.room, self); profile.remember(state.room); renderPairing(); },
    onChatChannel: (channel, peer) => state.chat?.attach(peer.peerId, channel),
    onChannel: (channel, peer) => { let entry = state.session.sessions.get(peer.peerId); if (!entry) { const session = createSession(peer); state.session.set(peer.peerId, session, peer); entry = state.session.sessions.get(peer.peerId); } entry.session.attachChannel(channel); },
    onMembers: (peers, edges) => { const firstPeers = !knownPeers.size && peers.length; state.chat?.updatePeers(peers.filter(p => p.features?.includes('chat-v1'))); for (const peer of peers) { if (!knownPeers.has(peer.peerId)) { knownPeers.add(peer.peerId); targets.add(peer.peerId); } const entry = state.session.sessions.get(peer.peerId); if (entry) Object.assign(entry.peer, peer); } if (firstPeers) $('#invite-options').open = false; renderDevices(peers, edges); },
    onRemoved: id => { state.session.remove(id); state.chat?.remove(id); deviceResults.delete(id); },
    onConnected: () => { renderDevices(); error(); pumpChat(); },
    onSignaling: online => { $('#signal-note').textContent = online ? '' : t('房间服务暂时断开，正在恢复；已建立的直连仍可继续。'); },
    onRetryError: message => { $('#signal-note').textContent = t(message); },
    onEnded: reason => { cleanup(t('房间已结束')); error(reason); },
  });
  else state.link = new RoomLink(room, {
    onChannel: channel => state.session?.attachChannel(channel),
    onConnecting: () => { if (state.room?.role === 'host' && state.link?.peer) state.room.pairingUsed = true; renderPairing(); connection(t('正在直连…')); },
    onConnected: () => {
      connection(t('已直连'), true); error(); $('#signal-note').textContent = '';
      if (state.room?.role === 'host') state.room.pairingUsed = true; renderPairing();
      pumpChat();
      if ($('#resume-note').textContent.startsWith(t('连接暂时中断'))) $('#resume-note').textContent = t('连接已恢复，继续本次传输。');
    },
    onPaused: () => connection(t('连接中断，正在重连…')),
    onSignaling: online => { $('#signal-note').textContent = online ? '' : t('房间服务暂时断开，正在恢复；已建立的直连仍可继续。'); },
    onRetryError: message => { $('#signal-note').textContent = t(message) + t(' 正在重试。'); },
    onBlocked: message => { connection(t('直连未成功'), false, true); $('#signal-note').textContent = t(message); },
    onPeerLeft: () => { if (state.room?.role === 'host') { state.room.pairingUsed = false; state.room.pairingExpiresAt = 0; } renderPairing(); connection(t('等待另一台设备重新加入')); $('#signal-note').textContent = t('对方已离线，房间保留，可获取新配对码或重新打开邀请链接加入。'); },
    onDiagnostics: value => { $('#connection-detail').textContent = t('连接路径：本机 ') + value.local + t(' · 对方 ') + value.remote + ' · ' + (value.ice === 'connected' || value.ice === 'completed' ? t('已接通') : value.gathering === 'complete' ? t('地址探测完成') : t('正在探测')); },
    onEnded: reason => { cleanup(t('房间已结束')); error(reason); },
  });
  controls(); updateExpiry();
}
function cleanup(label = t('尚未连接')) {
  // Ending a room leaves this page idle until the user starts a connection or opens the site again.
  if (state.room) nearby.autoConnect = false;
  state.autoSendPending = false;
  state.stopQueue = true;
  for (const item of state.files) if (item.status === 'pending') item.status = 'cancelled';
  document.body.classList.remove('has-room');
  $('#room-details').before($('#connection-label'));
  try { sessionStorage.removeItem(ROOM_CACHE); } catch {}
  for (const message of state.chatQueue) message.node.querySelector('.chat-status').textContent = t('未发送 · 房间已结束');
  state.chatQueue = []; state.currentChat = null; state.busy = false; state.chatBusy = false; state.chat?.dispose(); state.chat = null;
  state.history?.dispose();state.history=null;receivingHashes.clear();renderRoomFiles();
  state.room = null; state.link?.dispose(); state.link = null; const session = state.session; state.session = null; session?.dispose();
  trust.reset(); renderTrust(); discoveryStatus = ''; beginDiscovery();
  state.remote = null; targets.clear(); knownPeers.clear(); deviceResults.clear(); $('#devices-panel').hidden = true; $('#device-list').replaceChildren(); capacity(); $('#room-details').hidden = true; $('#invite-link').value = ''; $('#join-link').value = ''; $('#pair-code').value = ''; connection(label, false, label !== t('尚未连接'));
  if (state.qrUrl) { URL.revokeObjectURL(state.qrUrl); state.qrUrl = null; }
  $('#qr-dialog').close();
  const url = new URL(location.href); url.searchParams.delete('group'); url.searchParams.delete('room'); url.hash = ''; history.replaceState(null, '', url);
}
async function roomAction(action) {
  if (state.roomBusy || state.room) return;
  state.roomBusy = true; error(); controls();
  try {
    if (!window.RTCPeerConnection || !globalThis.crypto?.getRandomValues) throw new Error(t('此浏览器不支持直连传输，请使用新版 Edge、Chrome 或 Safari。'));
    await action();
  } catch (e) { if (state.room) { await api(roomPath(state.room), { method: 'DELETE' }).catch(() => {}); cleanup(); } error(e.message); }
  finally { state.roomBusy = false; controls(); }
}
$('#create-room').addEventListener('click', () => roomAction(async () => enter(await (await api('/api/groups', { method: 'POST', data: {...profile.joinData(),usageMode:new URL(location.href).searchParams.get('stats')==='test'?'test':'production'}, auth: false })).json())));
$('#pair-form').addEventListener('submit', event => {
  event.preventDefault(); const code = $('#pair-code').value.replace(/\s/g, '');
  roomAction(async () => { if (!/^\d{6}$/.test(code)) throw new Error(t('请输入 6 位数字配对码。')); const room = await (await api('/api/pair', { method: 'POST', data: { code, ...profile.pairData(code) }, auth: false })).json(); profile.remember(room, code); await enter(room); });
});
$('#refresh-pair-code').addEventListener('click', async () => {
  if (!state.room || state.room.role !== 'host' || state.roomBusy) return;
  state.roomBusy = true; controls(); error();
  try { Object.assign(state.room, await (await api(roomPath(state.room) + '/pairing-code', { method: 'POST', data: {} })).json()); renderPairing(); }
  catch (failure) { error(failure.message); }
  finally { state.roomBusy = false; controls(); }
});
function renderPairing() {
  if (!state.room) return;
  const host = state.room.role === 'host'; $('#pairing-panel').hidden = !host && !state.room.group;
  $('#invite-options').hidden = $('#pairing-panel').hidden;
  if (!host && !state.room.group) return;
  const used = !state.room.group && state.room.pairingUsed, remaining = Math.max(0, Math.ceil((state.room.pairingExpiresAt - Date.now()) / 1000));
  $('#pairing-code').hidden = used || !remaining || !state.room.pairingCode;
  $('#pairing-code').textContent = state.room.pairingCode?.replace(/^(\d{3})(\d{3})$/, '$1 $2') || '';
  $('#pairing-status').textContent = used ? t('已有设备加入，配对码已失效。') : remaining && state.room.pairingCode ? t('有效期 ') + Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0') + (state.room.group ? t(' · 可供多台设备加入') : t(' · 仅可配对一次')) : !state.room.pairingCode && state.room.group ? t('当前房间未生成配对码。') : host ? t('配对码已过期，请获取新配对码。') : t('配对码已过期，请让房间创建者更新，或使用邀请链接。');
  $('#refresh-pair-code').hidden = !host || used || !!remaining;
}
async function joinInvite(value) {
  const invite = readInvite(value); if (!invite) throw new Error(t('请使用本站生成的完整房间链接。'));
  const {roomId: id, group} = invite;
  await enter(await (await api('/api/' + (group ? 'groups' : 'rooms') + '/' + id + '/join', { method: 'POST', data: group ? profile.joinData(id) : {}, auth: false })).json());
}
function openInitialInvite(value) {
  return joinInvite(value).catch(failure => {
    if ([404, 410].includes(failure.status)) cleanup();
    throw failure;
  });
}
$('#rename-device').addEventListener('click', () => { $('#device-name').value = deviceLabel(state.room); $('#name-dialog').showModal(); $('#device-name').focus(); });
$('#name-form').addEventListener('submit', async event => { event.preventDefault(); if (!state.room?.group) return; const label = $('#device-name').value.trim(); try { const result = await (await api(roomPath(state.room) + '/profile', {method:'POST',data:{label}})).json(); Object.assign(state.room,result); profile.setName(result.label); $('#name-dialog').close(); renderDevices(); } catch (failure) { $('#name-error').textContent = t(failure.message); } });
$('#cancel-name').addEventListener('click', () => $('#name-dialog').close());
$('#join-form').addEventListener('submit', event => { event.preventDefault(); roomAction(() => joinInvite($('#join-link').value.trim())); });
$('#leave-room').addEventListener('click', async () => {
  const leaving = state.room; if (!leaving) return;
  try { await api(roomPath(leaving), { method: 'DELETE' }); }
  catch (e) { if (state.room === leaving) error(e.message); return; }
  // The server's closed event may already have cleaned up this room.
  if (state.room === leaving) cleanup();
});
$('#reconnect').addEventListener('click', () => state.link?.reconnect(true));
$('#copy-diagnostics').addEventListener('click', async () => {
  const peers = await Promise.all((state.link?.members || []).map(async peer => {
    const edge = state.link?.edges.get(peer.peerId), d = edge?.diagnostics || {};
    const connectivity=await Promise.race([edge?.inspectConnectivity?.()||Promise.resolve({supported:false}),new Promise(resolve=>setTimeout(()=>resolve({supported:false}),1500))]);
    return { name:peer.label, kind:peer.kind, online:peer.online, connected:!!edge?.connected, blocked:!!edge?.blocked, stage:edge?.pc?.signalingState || 'none', ice:d.ice || 'unknown', gathering:d.gathering || 'unknown', localCandidates:d.local ?? 0, remoteCandidates:d.remote ?? 0, remoteApplied:d.remoteApplied||0,generation:d.generation,localRoutes:d.localRoutes||{},remoteRoutes:d.remoteRoutes||{},candidateErrors:d.candidateErrors||[],connectivity,error:edge?.lastError || '' };
  }));
  const report = { version:'0.8.1',build:CONNECTION_BUILD,diagnosticSchema:2, browser:navigator.userAgent, secureContext:isSecureContext, rtcAvailable:typeof RTCPeerConnection==='function', status:$('#connection-label').textContent, signaling:state.link?.ws?.readyState ?? null, kind:state.room?.kind, peers };
  copyText(JSON.stringify(report,null,2), $('#copy-diagnostics'));
});
function updateExpiry() {
  if (!state.room) return;
  renderPairing();
  $('#room-expiry').hidden = !Number.isFinite(state.room.expiresAt);
  if (!Number.isFinite(state.room.expiresAt)) return;
  const seconds = Math.max(0, Math.ceil((state.room.expiresAt - Date.now()) / 1000));
  $('#room-expiry').textContent = t('房间剩余 ') + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
setInterval(updateExpiry, 1000);
async function copyText(text, button) {
  try { await navigator.clipboard.writeText(text); const original = button.textContent; button.textContent = t('已复制'); setTimeout(() => { button.textContent = original; }, 1500); }
  catch { $('#copy-dialog textarea').value = text; $('#copy-dialog').showModal(); $('#copy-dialog textarea').focus(); $('#copy-dialog textarea').select(); }
}
$('#copy-link').addEventListener('click', () => copyText($('#invite-link').value, $('#copy-link')));
$('#show-qr').addEventListener('click', async () => {
  if (!state.room) return;
  try { const canvas = document.createElement('canvas'); await drawQR(canvas, $('#invite-link').value); $('#qr-image').src = canvas.toDataURL('image/png'); $('#qr-dialog').showModal(); }
  catch (e) { error(e.message); }
});
$('#qr-dialog button').addEventListener('click', () => $('#qr-dialog').close()); $('#copy-dialog button').addEventListener('click', () => $('#copy-dialog').close());
window.addEventListener('beforeunload', event => { if (state.busy || state.session?.incoming) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('pagehide', () => {
  nearby.stop();
  state.link?.dispose(); state.session?.dispose(); state.chat?.dispose();
  state.history?.dispose();
  for (const url of state.urls.values()) URL.revokeObjectURL(url); releasePreviews(); store.dispose().catch(() => {});
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
$('#text-draft').value = ''; $('#files').value = ''; controls();
let inviteRoom; try { inviteRoom = readInvite(location.href)?.roomId; } catch (failure) { error(failure.message); }
let savedRoom;
try { const saved = JSON.parse(sessionStorage.getItem(ROOM_CACHE)); if (saved?.resumeId === history.state?.rereResume && saved?.room?.roomId === inviteRoom && (saved.room.group&&saved.room.expiresAt===null||saved.room.expiresAt > Date.now())) savedRoom = saved.room; } catch {}
if (savedRoom) roomAction(async () => {
  state.room = savedRoom;
  try { const restored = await (await api(roomPath(savedRoom) + '/resume', { method: 'POST', data: savedRoom.group ? profile.joinData(savedRoom.roomId) : {} })).json(); state.room = null; await enter(restored); }
  catch (failure) { const invite = location.href; state.room = null; cleanup(); if (failure.status === 401 && savedRoom.role === 'guest') await openInitialInvite(invite); else throw failure; }
});
else if (inviteRoom) roomAction(() => openInitialInvite(location.href));
else beginDiscovery();
document.addEventListener('visibilitychange', () => { if (!document.hidden) nearby.refresh(); });
window.addEventListener('hashchange', () => {
  const params = new URLSearchParams(location.hash.slice(1)), id = params.get('group') || params.get('room');
  if (!id) return;
  if (!state.room) roomAction(() => joinInvite(location.href));
  else if (state.room.roomId !== id) error(t('请先退出当前房间，再加入新的房间。'));
});
