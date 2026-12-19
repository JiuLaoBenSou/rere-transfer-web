import {UsageReporter, webProgress} from './usage.js?v=firstfile1';
import {drawQR} from './vendor/reference/qr.js?v=streamhash2';
import {t,initPage,getLanguage} from './i18n.js?v=firstfile1';
// Codex / 2026-10-25. Local controller. File/text bytes use the DataChannel only.
import { TransferSession } from './transfer.js?v=streamhash2';
import { archiveBundle, bundleHint, isFinalCutBundle, MAX_PACKED_BYTES } from './final-cut-bundle.js?v=streamhash2';
import { TransferRate, formatRate } from './transfer-rate.js?v=streamhash2';
import { ReceiverStore } from './receiver-store.js?v=streamhash2';
import { RoomLink, CONNECTION_BUILD } from './room-link.js?v=inbox1';
import { GroupLink } from './group-link.js?v=inbox1';
import { RoomTransfers } from './room-transfers.js?v=streamhash2';
import { createTransferMark } from './transfer-mark.js?v=streamhash2';
import { apiURL, appBaseURL, inviteURL, readInvite } from './app-config.js?v=firstfile1';
import { languageEntryFile } from './locales.js?v=firstfile1';
import { deviceKind, deviceLabel, DeviceProfile } from './device-profile.js?v=streamhash2';
import { RoomChat } from './room-chat.js?v=streamhash2';
import { RoomFiles } from './room-files.js?v=streamhash2';
import { randomId } from './id.js?v=streamhash2';
import { imageType, imageAsPng, copyImage } from './image-preview.js?v=streamhash2';
import { useNativeDownload, nativeImageCopyAvailable, copyNativeImage } from './native-file.js?v=streamhash2';
import { InboxActions } from './inbox-actions.js?v=streamhash2';
import { NearbyClient } from './nearby.js?v=webreceive1';
initPage();
const $ = selector => document.querySelector(selector);
const desktopApp = document.body.classList.contains('desktop-app');
const WEB_STANDBY = 'rere-web-standby-v1';
let activeTab = desktopApp || !navigator.locks;
let webStandby = false;
let leavingNearby;
const joinForm = $('#join-form');
const joinLink = $('#join-link');
const inviteLink = $('#invite-link');
const qrDialog = $('#qr-dialog');
// Internal tools are opt-in; ordinary invitations never carry this flag.
const debugMode = new URL(location.href).searchParams.get('debug') === '1';
$('#copy-diagnostics').hidden = !debugMode;
const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
if (!desktopApp) $('#qr-note').textContent = loopback ? t('当前二维码仅供本机预览，手机无法访问。') : t('用同一局域网下的手机扫码。请保持电脑上的页面打开。');
const store = new ReceiverStore();
const profile = new DeviceProfile();
const state = { room: null, link: null, session: null, chat: null, history: null, chatBusy: false, connected: false, busy: false, roomBusy: false, files: [], autoSendPending: false, urls: new Map(), receivedHashes: new Set(), qrUrl: null, stopQueue: false, remote: null, chatQueue: [], currentChat: null };
const nearby = new NearbyClient(profile, renderNearby);
const attempts = new Set();
const autoAttempts = new Map();
let nearbyAction = false, nearbyView = '', pairFallbackTimer;
let offlineRoomTimer, leavingRoom;
let pairOffer;
window.canChangeLanguage = () => !state.busy && !state.session?.incoming && !inboxActions.packing;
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
function error(message = '') {
  const inDialog = $('#pair-dialog').open;
  $('#room-error').textContent = $('#pair-error').textContent = t(message);
  $('#room-error').hidden = !message || inDialog;
  $('#pair-error').hidden = !message || !inDialog;
}
function connection(label, connected = false, failed = false) {
  state.connected = connected; if(connected) {
    clearTimeout(pairFallbackTimer);
    if ($('#pair-hint')) $('#pair-hint').hidden = true;
    progress('connected');
  } transferMark.setConnected(connected);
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
  if (!state.autoSendPending || state.busy || state.preparingDrop || autoSendScheduled || !fileRecipientsReady()) return;
  autoSendScheduled = true;
  // Connection and capability callbacks can render repeatedly in the same turn.
  queueMicrotask(() => {
    autoSendScheduled = false;
    if (state.autoSendPending && !state.busy && !state.preparingDrop && fileRecipientsReady()) sendQueue();
  });
}
function controls() {
  const desktopStandby = $('#standby-for-desktop');
  if (desktopStandby) desktopStandby.disabled = state.roomBusy || nearbyAction || !!state.room;
  if (joinForm) {
    joinForm.querySelector('button').disabled = state.roomBusy || !!state.room;
    joinLink.disabled = state.roomBusy || !!state.room;
  }
  $('#pair-form button').disabled = state.roomBusy || !!state.room; $('#pair-code').disabled = state.roomBusy || !!state.room;
  $('#refresh-pair-code').disabled = state.roomBusy;
  $('#retry-files').hidden = !state.files.some(item => ['failed', 'cancelled'].includes(item.status));
  $('#retry-files').disabled = !fileRecipientsReady() || state.busy;
  const chatReady = state.room?.group ? !!state.chat?.connected.length : state.connected && !state.busy;
  $('#send-text').disabled = !chatReady || !$('#text-draft').value.trim().length || state.chatQueue.length >= 20;
  $('#choose-file').disabled = $('#files').disabled = $('#clear-files').disabled = state.busy || state.preparingDrop===true;
  $('#cancel-send').hidden = !state.busy; $('#language-select').disabled = state.busy || !!state.session?.incoming;
  $('#reconnect').hidden = $('#reconnect').disabled = !reconnectNeeded();
  document.querySelectorAll('.device-row input').forEach(input => { input.disabled = state.busy; });
  const pending = state.files.some(item => item.status !== 'done');
  const selectedPeers = (state.link?.members || []).filter(peer => targets.has(peer.peerId));
  $('#file-recipients').textContent = selectedPeers.length ? selectedPeers.map(peer => peer.label).join(' · ') : t('请选择接收设备');
  $('#file-send-hint').hidden = !state.files.length || (state.busy && !state.room);
  $('#file-send-hint').textContent = state.busy ? t('文件传输中，可随时停止。')
    : pending && !state.autoSendPending ? t('未完成的文件请点击「重试未完成」。')
    : !state.room ? t('等待连接…')
    : state.room.group && !targets.size ? t('请勾选接收设备；已选文件将在连接后自动发送。')
    : !fileRecipientsReady() ? t('等待所选设备连接；连接后自动发送已选文件。')
    : pending ? t('即将自动发送…') : '';
  if (!$('#file-send-hint').textContent) $('#file-send-hint').hidden = true;
  $('#text-send-hint').textContent = !chatReady ? (state.room ? t('等待连接…') : t('连接另一台设备，开始聊天。')) : t('Enter 发送 · Shift+Enter 换行');
  scheduleAutoSend();
}
async function api(route, { method = 'GET', data, auth = true, token = state.room?.token, keepalive = false } = {}) {
  const response = await fetch(apiURL(route), { method, headers: { 'Content-Type': 'application/json', ...(auth && token ? { Authorization: 'Bearer ' + token } : {}) }, body: data === undefined ? undefined : JSON.stringify(data), keepalive });
  if (!response.ok) { const json = await response.json().catch(() => ({})); throw Object.assign(new Error(t(json.error) || t('连接服务暂时不可用，请重试。')), { status: response.status }); }
  return response;
}
function textElement(tag, text, className) { const node = document.createElement(tag); node.textContent = text; if (className) node.className = className; return node; }
function actionButton(label, handler, style = 'quiet') {
  const button = textElement('button', label, style); button.type = 'button'; button.addEventListener('click', handler); return button;
}
const testUsage = new URL(location.href).searchParams.get('stats') === 'test';
const progress = webProgress({testUsage, desktopApp});
const peerName = peer => peer.alias ? deviceLabel({label:peer.alias})+' · '+t(peer.kind) : t(peer.kind)+' · '+peer.suffix;
class PairCodeLink extends RoomLink {
  handle(message) {
    if(message.type==='members'&&message.peers.length) this.hooks.onPair();
    if(message.type==='closed') return super.handle(message);
  }
}
function releasePairOffer(room) {
  return api(roomPath(room)+'?waiting=1',{method:'DELETE',token:room.token,keepalive:true});
}
function discardPairOffer(release = true) {
  const previous = pairOffer;
  pairOffer = undefined;
  previous?.watch?.dispose();
  if(release && previous?.room) releasePairOffer(previous.room).catch(()=>{});
}
function renderOwnCode() {
  const code = pairOffer?.room?.pairingCode;
  const active = !!code && pairOffer.room.pairingExpiresAt > Date.now();
  const shown = active && pairOffer.online ? code.replace(/^(\d{3})(\d{3})$/, '$1 $2') : '';
  const output = $('#my-pair-code');
  if(output.textContent!==shown)output.textContent=shown;
  output.hidden = !shown;
  $('#my-pair-code-status').hidden = !!shown || !pairOffer || (!!code && !active);
  // A code is only displayed while its listener is ready to receive the other device.
  $('#new-my-pair-code').hidden = !!pairOffer && (!pairOffer.room || active);
  if(code && !active && !state.roomBusy) discardPairOffer();
}
async function preparePairOffer() {
  if(pairOffer || state.room || !$('#pair-dialog').open) return;
  const current = pairOffer = {};
  renderOwnCode();
  try {
    const room = await (await api('/api/groups',{method:'POST',auth:false,data:{
      ...profile.joinData(),awaitingPair:true,usageMode:testUsage?'test':'production'
    }})).json();
    if(pairOffer!==current) { releasePairOffer(room).catch(()=>{}); return; }
    current.room = room;
    current.watch = new PairCodeLink(room,{
      onPair:()=>{ if(pairOffer===current&&!state.roomBusy) roomAction(()=>enter(room)); },
      onSignaling:online=>{ current.online=online; if(pairOffer===current)renderOwnCode(); },
      onEnded:()=>{ if(pairOffer===current){discardPairOffer(false);renderOwnCode();} }
    });
  } catch(failure) {
    if(pairOffer!==current) return;
    discardPairOffer(false);
    renderOwnCode();
    error(failure.message);
  }
}
function beginDiscovery() {
  if (!activeTab || webStandby || !window.RTCPeerConnection || !isSecureContext) return;
  nearby.start();
  if (nearby.autoConnect) schedulePairFallback();
}
function showPairDialog(preferCode = true) {
  const dialog = $('#pair-dialog');
  if (!activeTab || webStandby || dialog.open) return;
  clearTimeout(pairFallbackTimer);
  nearby.pairing = preferCode;
  nearby.refresh();
  dialog.showModal();
  preparePairOffer();
}
function schedulePairFallback(room = null) {
  clearTimeout(pairFallbackTimer);
  pairFallbackTimer = setTimeout(async () => {
    if (!activeTab || webStandby || room !== state.room || state.connected || document.hidden || state.roomBusy || state.busy || state.session?.incoming) return;
    if (qrDialog.open) { schedulePairFallback(room); return; }
    if (desktopApp) {
      if (!room && (nearby.error || !navigator.onLine)) return;
      if ($('#app-menu').open) { schedulePairFallback(room); return; }
    }
    if (room) {
      try { await api(roomPath(room), {method:'DELETE'}); }
      catch (failure) { error(failure.message); return; }
      if (state.room === room) cleanup();
      if (state.room) return;
      error();
    }
    if (desktopApp) showPairDialog(false);
    else if (!state.room && $('#pair-hint')) $('#pair-hint').hidden = false;
  }, room ? 18000 : 16000);
}
async function discoveryOperation(task) {
  if (nearbyAction || state.room || state.roomBusy) return;
  nearbyAction = true;
  controls();
  try { await task(); }
  catch (failure) { error(failure.message); }
  finally { nearbyAction = false; controls(); renderNearby(); nearby.refresh(); }
}
function renderNearby() {
  const panel = $('#nearby-panel');
  panel.hidden = !nearby.active;
  if (panel.hidden) return;
  const snapshot = !nearby.hidden && nearby.snapshots.find(value=>value.scope==='nearby');
  const peers = snapshot?.peers || [];
  const incoming = snapshot?.incoming || [];
  const outgoing = snapshot?.outgoing || [];
  const autoReady = nearby.autoConnect && !nearby.pairing && !nearby.hidden && !state.room && !nearbyAction && !state.roomBusy &&
    !state.autoSendPending && !$('#pair-code').value.trim() && !joinLink?.value.trim();
  if (autoReady) {
    const ready = snapshot?.ready.find(invite=>!attempts.has(invite.requestId));
    const automatic = incoming.find(invite=>invite.automatic&&!attempts.has(invite.requestId));
    if (ready || automatic) {
      const invite = ready || automatic;
      attempts.add(invite.requestId);
      discoveryOperation(()=>roomAction(async ()=>{
        if (ready) {
          const room = await (await api('/api/groups/'+invite.roomId+'/join',{method:'POST',data:profile.joinData(invite.roomId),auth:false})).json();
          await enter(room);
          void nearby.request('consume',{scope:'nearby',requestId:invite.requestId},{keepalive:true}).catch(()=>{});
        } else {
          const {room} = await nearby.request('approve',{...profile.joinData(),scope:'nearby',requestId:invite.requestId,usageMode:testUsage?'test':'production'});
          await enter(room);
        }
      }));
      return;
    }
    if (nearby.id && !outgoing.some(invite=>['waiting','preparing','ready'].includes(invite.state))) {
      const peer = peers.find(value=>value.autoConnect && nearby.id<value.id && (autoAttempts.get(value.id)||0)<=Date.now());
      if (peer) {
        autoAttempts.set(peer.id,Date.now()+45000);
        discoveryOperation(()=>nearby.request('invite',{scope:'nearby',target:peer.id,automatic:true}).catch(failure=>{
          autoAttempts.set(peer.id,Date.now()+8000);
          if (!['设备正在处理另一条连接请求。','设备已离线，请重新查找。'].includes(failure.message)) throw failure;
        }));
        return;
      }
    }
  }
  const status = nearby.hidden || state.room ? ''
    : nearby.error ? t('连接服务暂时不可用，请重试。')
    : t('正在查找同一网络上的设备…');
  const view = JSON.stringify([peers,nearby.hidden,status,getLanguage()]);
  if (view === nearbyView) return;
  nearbyView = view;
  $('#nearby-self').textContent = t('本机 ') + deviceLabel({label:profile.alias});
  $('#nearby-visibility').textContent = nearby.hidden ? t('开启附近发现') : t('关闭附近发现');
  $('#nearby-visibility').setAttribute('aria-pressed',String(nearby.hidden));
  $('#nearby-list').replaceChildren(...peers.map(peer=>textElement('span',peerName(peer),'nearby-device')));
  $('#nearby-status').textContent = status;
}
$('#nearby-visibility').addEventListener('click',()=>nearby.setHidden(!nearby.hidden));
$('#show-pair-code').addEventListener('click',()=>showPairDialog());
$('#close-pair-code').addEventListener('click',()=>$('#pair-dialog').close());
$('#new-my-pair-code').addEventListener('click',()=>{error();preparePairOffer();});
$('#pair-dialog').addEventListener('close',()=>{
  if($('#pair-dialog').open)return;
  discardPairOffer();
  nearby.pairing = false;
  $('#pair-code').value='';
  nearby.refresh();
});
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
  const labels = { pending: t('待发送'), sending: t('发送中'), done: t('已接收 ✓'), failed: t('未完成'), unreadable:t('未完成'), cancelled: t('已停止') };
  for (const [index,item] of state.files.entries()) {
    const li = document.createElement('li'); li.dataset.status = item.status;
    const title = textElement('span', (index+1)+'. '+item.name); title.title = item.name;
    li.append(title, textElement('span', (item.file?formatBytes(item.file.size)+' · ':'') + labels[item.status], 'file-state'));
    if(item.reason)li.append(textElement('small',item.reason,'file-reason'));
    $('#file-list').append(li);
  }
  const done = state.files.filter(item => item.status === 'done').length;
  const current = state.files.findIndex(item=>item.status==='sending');
  $('#queue-summary').textContent = state.files.length
    ? t('已完成 {{done}} / {{total}} 个文件',{done,total:state.files.length}) + (current>=0?' · '+t('正在发送第 {{index}} 个',{index:current+1}):'') : '';
  $('#file-actions').hidden = !state.files.some(item => item.status !== 'done'); controls();
  follow();
}
function selected(files) {
  if (state.busy) return;
  const list = Array.from(files);
  if (list.length > 20) { error(t('一次最多选择 20 个文件。')); return; }
  const batch = $('#file-panel');
  if (state.files.some(item=>item.status!=='pending') && batch.parentElement === $('#chat-log')) {
    const archive = textElement('article', '', batch.className);
    archive.dataset.at = batch.dataset.at; archive.dataset.message = batch.dataset.message;
    const entries = textElement('ol', '', 'file-list'); entries.append(...$('#file-list').children);
    archive.append(textElement('div', t('我'), 'chat-meta'),textElement('p',$('#queue-summary').textContent,'queue-summary'), entries);
    batch.before(archive);
  }
  $('#transfer-staging').append(batch);
  $('.send-feedback').hidden = true; $('#send-status').textContent = ''; $('#send-progress').value = 0;
  error(); state.files = list.map(file => file.reason || isFinalCutBundle(file.name)
    ? {name:file.name,status:'unreadable',reason:file.reason||bundleHint()}
    : {file,name:file.name,status:'pending'});
  state.autoSendPending = state.files.some(item=>item.file); renderFiles();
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
const inboxActions = new InboxActions({store,dropZone,previous:$('#previous-files'),log:$('#chat-log')});
for (const type of ['dragenter', 'dragover']) dropZone.addEventListener(type, event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = state.busy || state.preparingDrop ? 'none' : 'copy';
  if (!state.busy && !state.preparingDrop) dropZone.classList.add('drag-over');
});
dropZone.addEventListener('dragleave', event => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('drag-over');
});
dropZone.addEventListener('drop', async event => {
  dropZone.classList.remove('drag-over');
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  if (state.busy || state.preparingDrop) return;
  const sources = [...event.dataTransfer.items].filter(item=>item.kind==='file')
    .map(item=>({entry:item.webkitGetAsEntry?.(),file:item.getAsFile()}));
  if (!sources.length) { selected(event.dataTransfer.files); return; }
  if (sources.length>20) { error(t('一次最多选择 20 个文件。')); return; }
  state.preparingDrop=true; controls();
  const files=[];
  let budget=MAX_PACKED_BYTES;
  try {
    for (const {entry,file} of sources) {
      if (!entry?.isDirectory) { if(file)files.push(file); continue; }
      if (!isFinalCutBundle(entry.name)) {
        files.push({name:entry.name,reason:t('请选择文件，或把文件夹压缩成 ZIP 再发送。')});
        continue;
      }
      try { const archive=await archiveBundle(entry,budget); files.push(archive); budget-=archive.size; }
      catch { files.push({name:entry.name,reason:bundleHint()}); }
    }
  } finally { state.preparingDrop=false; }
  selected(files);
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
      if (!item.file || item.status === 'done') continue;
      if (state.stopQueue || session!==state.session) break;
      sendRates.clear(); renderRates(); item.status = 'sending'; item.reason = ''; renderFiles();
      try {
        if (state.room?.group) { item.delivered ||= new Set(); await session.sendFile(item.file, recipients, item.delivered); }
        else await session.sendFile(item.file);
        progress('completed');
        item.status = 'done';
      }
      catch (e) { item.status = state.stopQueue ? 'cancelled' : 'failed'; item.reason = e.message; }
      renderFiles();
    }
    if(session!==state.session)return;
    const failed = state.files.findLast(item=>item.status==='failed');
    sendStatus(state.stopQueue ? t('发送队列已停止。未完成的文件可再次发送。') : state.files.every(item=>item.status==='done')
      ? t('队列发送完成，对方已接收并校验。') : failed?.reason || t('此批次有未完成的文件。'));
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
async function serveRoomFile(file, peerId, expectedHash) {
  if(state.busy||!file||!state.session?.connected.includes(peerId))throw Error('busy');
  const session=state.session;state.busy=true;controls();
  try{await session.sendFile(file,[peerId],undefined,expectedHash);}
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
async function showReceivedImage(item, result) {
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
  item.append(card); card.append(preview, actions);
  picture.addEventListener('error', () => {
    card.remove(); previewUrls.delete(url); URL.revokeObjectURL(url);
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
  if (meta.hash) { receivingHashes.set(meta.id,meta.hash);state.history?.receiving(meta.hash); }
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
  item.append(textElement('div', result.sender || t('对方'), 'chat-meta'));
  receivingHashes.delete(result.id);state.receivedHashes.add(result.hash);
  state.history?.addLocal({id:result.hash,name:result.name,size:result.size,from:result.senderId||state.room.peerId,label:result.sender||deviceLabel(state.room),at:Date.now()},result.blob);
  const url = URL.createObjectURL(result.blob); state.urls.set(result.id, url);
  const row = textElement('div', '', 'received-file-row');
  const details = textElement('div', '', 'received-file-main');
  const title = textElement('h3', result.name);
  const link = textElement('a', '', 'button download-file');
  link.href = url; link.download = result.name; link.title = t('下载文件');
  link.setAttribute('aria-label', `${t('下载文件')} · ${result.name}`);
  link.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>';
  useNativeDownload(link, result.blob);
  details.append(title, textElement('p', formatBytes(result.size) + t(' · SHA-256 已校验') + (receivedRate ? t(' · 平均 ') + formatRate(receivedRate.average) + ' · ' + receivedRate.elapsed.toFixed(1) + t(' 秒') : ''), 'receipt'));
  row.append(details, link); item.append(row);
  inboxActions.add(row, title, link, result); capacity();
  showReceivedImage(item, result).catch(() => {});
  follow(); notifyInbox(item, t('收到文件'));
}
function capacity() {
  const disk = store.mode==='disk';
  $('#capacity-note').textContent = t('本机接收：') + (disk ? t('临时磁盘模式')+' · '+t('按可用存储空间接收') : t('内存模式')+t(' · 单文件最多 ')+formatBytes(store.maxFile)) +
    t(' · 已接收文件 ') + formatBytes(store.retained) + (disk?'':' / '+formatBytes(store.maxInbox)) + t('，最多 20 条。') +
    (state.remote ? (state.remote.diskQuota?' · '+t('按可用存储空间接收'):t(' 对方单文件上限 ')+formatBytes(state.remote.maxFile)+'。') : '');
}
store.ready.then(capacity);
async function clearInbox() {
  if (state.busy) { error(t('请等待当前内容发送结束。')); return; }
  if (inboxActions.packing) { error(t('请等待文件打包完成。')); return; }
  if (state.session?.incoming) { error(t('请先完成或停止正在接收的内容。')); return; }
  $('#clear-inbox').disabled = true;
  try {
    for (const url of state.urls.values()) URL.revokeObjectURL(url); state.urls.clear();
    releasePreviews();
    await inboxActions.clear();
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
    onOffer: meta => {if(state.room===roomIdentity)onOffer(meta, session, peer);}, onReceived: result => { if(state.room!==roomIdentity){result.release().catch(()=>{});return;}if(result.kind==='file'){state.usage?.fileReceived(result.id);progress('completed');} onReceived(peer ? { ...result, sender: peer.label, senderId:peer.peerId } : result); queueMicrotask(controls); }, onSendStatus: sendStatus,
    onLocalCapabilities: capacity, onRemoteCapabilities: value => { if (peer) renderDevices(); else state.remote = value; capacity(); },
    onPrepareStart: () => { prepareStarted = performance.now(); prepareSeconds = 0; sendEntry = null; },
    onPrepareProgress: (bytes, total) => { prepareSeconds = (performance.now() - prepareStarted) / 1000; sendStatus(t('正在准备校验 ') + Math.round(bytes / total * 100) + '%…'); },
    onSendStart: ({ id, offset }) => {
      if (sendEntry) sendEntry.meter.rebase(offset);
      else { sendEntry = { meter: new TransferRate(offset), name: peer?.label || t('对方'), prepare: prepareSeconds, active: true }; sendRates.set(id, sendEntry); }
      renderRates();
    },
    onSendFinished: () => {
      if (sendEntry) { sendEntry.active = false; sendEntry.meter.finish(); renderRates(); }
      sendEntry = null; prepareSeconds = 0;
    },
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
  $('#device-count').textContent = t('{{count}} 个接收端', {count: peers.length + 1});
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
    if (remote) detail.textContent += remote.diskQuota?' · '+t('按可用存储空间接收'):t(' · 单文件 ') + formatBytes(remote.maxFile);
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
  connection(connected ? t('已直连 {{count}} 个接收端', {count:connected}) : blocked ? t('直连未成功') : retrying ? t('正在重新连接…') : peers.length ? t('正在直连…') : t('等待设备加入'), connected > 0, !connected && blocked);
  $('#connection-detail').textContent = '';
  if (!connected && peers.length && [...edges.values()].some(edge => edge.blocked)) $('#signal-note').textContent = t('请确认两端在同一局域网，再点「重新连接」。');
}
async function enter(room) {
  let connectedOnce = false;
  const checkOfflineRoom = () => {
    const link = state.link;
    if (state.room !== room || leavingRoom === room || !room.localOnly || !connectedOnce || link.connected || link.members.some(peer => peer.online)) {
      clearTimeout(offlineRoomTimer); offlineRoomTimer = undefined;
      return;
    }
    if (offlineRoomTimer) return;
    offlineRoomTimer = setTimeout(() => {
      offlineRoomTimer = undefined;
      if (state.room !== room || leavingRoom === room || link.connected || link.members.some(peer => peer.online)) return;
      if (state.busy || state.session?.incoming) { checkOfflineRoom(); return; }
      cleanup(t('尚未连接'), true);
      void api(roomPath(room), {method:'DELETE',token:room.token,keepalive:true}).catch(()=>{});
    }, 5000);
  };
  discardPairOffer(pairOffer?.room?.roomId!==room.roomId);
  profile.remember(room); document.body.classList.add('has-room');
  const resumeId = globalThis.crypto.randomUUID?.() || String(Date.now()) + Math.random();
  try { sessionStorage.setItem(ROOM_CACHE, JSON.stringify({ room, resumeId })); } catch {}
  const pageUrl = new URL(location.href); pageUrl.searchParams.delete('group'); pageUrl.searchParams.delete('room'); pageUrl.hash = (room.group ? 'group=' : 'room=') + room.roomId; history.replaceState({ rereResume: resumeId }, '', pageUrl);
  state.room = room; state.usage = new UsageReporter(room); state.remote = null;
  clearTimeout(pairFallbackTimer); $('#pair-dialog').close();
  nearby.autoConnect=false; nearby.start(); nearby.refresh(); renderNearby();
  if(room.localOnly)schedulePairFallback(room);
  targets.clear(); deviceResults.clear(); knownPeers.clear();
  $('#previous-files').append(...$('#chat-log').querySelectorAll('.received-item:has(.download-file)'));
  $('#transfer-staging').append($('#file-panel'));
  $('#chat-log').replaceChildren(); updateConversation();
  fileVisibility.disconnect(); fileNotice.hidden = true; $('#room-files').open = false;
  inboxActions.render();
  $('#clear-inbox').hidden = !$('#previous-files').childElementCount;
  $('#devices-panel').open = desktopApp;
  if (state.files.some(item => item.status === 'pending')) addToConversation($('#file-panel'));
  else selected([]);
  state.history = room.group ? new RoomFiles(room.peerId,{send:(id,data)=>state.chat?.sendControl(id,data),serve:(file,id,hash)=>{if(state.room!==room)throw Error('room-ended');return serveRoomFile(file,id,hash);},onChange:renderRoomFiles}) : null;
  state.session = room.group ? new RoomTransfers((id, result) => { if(state.room===room){deviceResults.set(id, result); renderDevices();} },(file,receipt)=>{if(state.room===room&&receipt?.hash)state.history?.addLocal({id:receipt.hash,name:file.name,size:file.size,from:room.peerId,label:deviceLabel(state.room),at:Date.now()},file);}) : createSession();
  state.chat = room.group ? new RoomChat(room.peerId, {
    selfLabel:()=>deviceLabel(state.room),
    onMessage: message => { const peer = state.link?.members.find(p => p.peerId === message.from); chatBubble(message.text, message.from===room.peerId, peer?.label || message.label || t('房间设备'),message); },
    onPeerOpen:id=>state.history?.connect(id),
    onPeerClose:id=>state.history?.disconnect(id),
    onControl:(id,data)=>state.history?.receive(id,data),
    onChange: () => { controls(); pumpChat(); },
  }) : null;
  if (joinLink) joinLink.value = '';
  $('#active-room-status').append($('#connection-label'));
  $('#invite-options').open = true;
  $('#room-details').hidden = false; inviteLink.value = inviteURL(room, document.body.dataset.theme);
  $('#leave-room').textContent = t('断开连接');
  $('#resume-note').textContent = ''; $('#signal-note').textContent = '';
  $('#pair-code').value = '';
  connection(room.role === 'host' ? t('等待另一台设备') : t('正在直连…'));
  if (room.group) state.link = new GroupLink(room, {
    onSelf: self => { Object.assign(state.room, self); profile.remember(state.room); renderPairing(); },
    onChatChannel: (channel, peer) => state.chat?.attach(peer.peerId, channel),
    onChannel: (channel, peer) => { let entry = state.session.sessions.get(peer.peerId); if (!entry) { const session = createSession(peer); state.session.set(peer.peerId, session, peer); entry = state.session.sessions.get(peer.peerId); } entry.session.attachChannel(channel); },
    onMembers: (peers, edges) => { const firstPeers = !knownPeers.size && peers.length; state.chat?.updatePeers(peers.filter(p => p.features?.includes('chat-v1'))); for (const peer of peers) { if (!knownPeers.has(peer.peerId)) { knownPeers.add(peer.peerId); targets.add(peer.peerId); } const entry = state.session.sessions.get(peer.peerId); if (entry) Object.assign(entry.peer, peer); } if (firstPeers) $('#invite-options').open = false; renderDevices(peers, edges); checkOfflineRoom(); },
    onRemoved: id => { state.session.remove(id); state.chat?.remove(id); deviceResults.delete(id); },
    onConnected: () => { connectedOnce = true; renderDevices(); error(); pumpChat(); },
    onSignaling: online => { $('#signal-note').textContent = online ? '' : t('房间服务暂时断开，正在恢复；已建立的直连仍可继续。'); },
    onRetryError: message => { $('#signal-note').textContent = t(message); },
    onEnded: (reason, cause) => {
      if (state.room !== room) return;
      if (room.localOnly && ['expired','stale-seat','auth'].includes(cause) && leavingRoom !== room) { cleanup(t('尚未连接'), true); return; }
      cleanup(t('连接已结束。'));
      if (room.localOnly && !connectedOnce) showPairDialog();
      else if(reason!==t('房间已结束，请重新创建。')) error(reason);
    },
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
    onEnded: reason => { cleanup(t('连接已结束。')); error(reason); },
  });
  controls(); updateExpiry();
}
function cleanup(label = t('尚未连接'), rediscover = false) {
  clearTimeout(pairFallbackTimer);
  clearTimeout(offlineRoomTimer); offlineRoomTimer = undefined;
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
  if (rediscover) { autoAttempts.clear(); nearby.resumeDiscovery(); }
  beginDiscovery(); renderNearby();
  state.remote = null; targets.clear(); knownPeers.clear(); deviceResults.clear(); $('#devices-panel').hidden = true; $('#device-list').replaceChildren(); capacity(); $('#room-details').hidden = true; inviteLink.value = ''; $('#pair-code').value = ''; connection(label, false, label !== t('尚未连接'));
  if (joinLink) joinLink.value = '';
  if (state.qrUrl) { URL.revokeObjectURL(state.qrUrl); state.qrUrl = null; }
  qrDialog.close();
  const url = new URL(location.href); url.searchParams.delete('group'); url.searchParams.delete('room'); url.hash = ''; history.replaceState(null, '', url);
}
async function roomAction(action) {
  if (!activeTab || webStandby || state.roomBusy || state.room) return;
  state.roomBusy = true; error(); controls();
  try {
    if (!window.RTCPeerConnection || !globalThis.crypto?.getRandomValues) throw new Error(t('此浏览器不支持直连传输，请使用新版 Edge、Chrome 或 Safari。'));
    await action();
  } catch (e) { if (state.room) { await api(roomPath(state.room), { method: 'DELETE' }).catch(() => {}); cleanup(); } error(e.message); }
  finally { state.roomBusy = false; controls(); }
}
$('#pair-form').addEventListener('submit', async event => {
  event.preventDefault(); const code = $('#pair-code').value.replace(/\s/g, '');
  await roomAction(async () => {
    if (!/^\d{6}$/.test(code)) throw new Error(t('请输入 6 位数字配对码。'));
    const own = pairOffer?.room;
    if (own?.pairingCode===code) throw new Error(t('请输入对方设备的配对码。'));
    if (own) {
      try { await releasePairOffer(own); }
      catch(failure) {
        if(failure.status===409){await enter(own);return;}
        if(![401,404,410].includes(failure.status))throw failure;
      }
    }
    discardPairOffer(false);
    renderOwnCode();
    const room = await (await api('/api/pair',{method:'POST',data:{code,...profile.pairData(code)},auth:false})).json();
    profile.remember(room,code);
    await enter(room);
  });
  if(!state.room && !pairOffer) preparePairOffer();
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
  $('#pairing-status').textContent = used ? t('已有设备加入，配对码已失效。') : remaining && state.room.pairingCode ? t('有效期 ') + Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0') + (state.room.group ? t(' · 可供多台设备加入') : t(' · 仅可配对一次')) : !state.room.pairingCode && state.room.group ? '' : t('配对码无效或已过期。');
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
joinForm?.addEventListener('submit', event => { event.preventDefault(); roomAction(() => joinInvite(joinLink.value.trim())); });
$('#leave-room').addEventListener('click', async () => {
  const leaving = state.room; if (!leaving || leavingRoom === leaving) return;
  leavingRoom = leaving;
  try { await api(roomPath(leaving), { method: 'DELETE' }); }
  catch (e) { if (state.room === leaving) error(e.message); return; }
  finally { if (leavingRoom === leaving) leavingRoom = undefined; }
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
  if($('#pair-dialog').open)renderOwnCode();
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
const copyLink = $('#copy-link');
copyLink.addEventListener('click', () => copyText(desktopApp ? qrDialog.dataset.link : inviteLink.value, copyLink));
function phoneURL() {
  const home = new URL(languageEntryFile(getLanguage()) || './', appBaseURL());
  if (!desktopApp) {
    home.searchParams.set('theme',document.body.dataset.theme);
    home.searchParams.set('via','qr');
    if (testUsage) home.searchParams.set('stats','test');
  }
  return home.href;
}
if (!desktopApp && $('#quick-qr')) {
  const title = $('#room-heading'), help = title.nextElementSibling;
  const mobile = ['Android','iPhone','iPad'].includes(deviceKind()) || matchMedia('(max-width: 680px)').matches;
  const address = document.createElement('strong');
  address.textContent = 'rerechuan.com';
  if (mobile) {
    $('#show-pair-code').className = 'primary';
    title.replaceChildren(t('在电脑上打开')+' ', address);
    help.textContent = t('手机和电脑连入同一网络，保持两个页面打开。');
  } else {
    const canvas = $('#quick-qr');
    drawQR(canvas, phoneURL()).then(() => {
      canvas.style.removeProperty('width');
      canvas.style.removeProperty('height');
      canvas.hidden = false;
      $('.connect-bar').classList.add('scan-ready');
      help.replaceChildren(t('用手机相机扫码，或在另一台设备打开此网址。')+' ', address);
      const note = document.createElement('p');
      note.textContent = t('手机和电脑连入同一网络，保持两个页面打开。');
      help.after(note);
    }).catch(() => {}); // Keep the original QR and code buttons on render failure.
  }
}
async function showPhoneQR() {
  if (!activeTab || webStandby || qrDialog.open) return;
  const invitation = inviteLink.value;
  try {
    const href = invitation || phoneURL();
    const canvas = document.createElement('canvas');
    await drawQR(canvas, href);
    $('#qr-image').src = canvas.toDataURL('image/png');
    qrDialog.dataset.link = href;
    if (desktopApp) {
      $('[data-desktop-copy="phoneOpen"]').hidden = Boolean(invitation);
      $('[data-desktop-copy="phoneJoin"]').hidden = !invitation;
    }
    qrDialog.showModal();
  }
  catch (e) { error(e.message); }
}
$('#show-qr').addEventListener('click', showPhoneQR);
$('#show-web-qr')?.addEventListener('click', showPhoneQR);
if (!desktopApp) qrDialog.querySelector('button').addEventListener('click', () => qrDialog.close());
$('#copy-dialog button').addEventListener('click', () => $('#copy-dialog').close());
window.addEventListener('beforeunload', event => { if (state.busy || state.session?.incoming) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('pagehide', () => {
  discardPairOffer();
  nearby.stop();
  state.link?.dispose(); state.session?.dispose(); state.chat?.dispose();
  state.history?.dispose();
  for (const url of state.urls.values()) URL.revokeObjectURL(url); releasePreviews(); store.dispose().catch(() => {});
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
$('#text-draft').value = ''; $('#files').value = ''; controls();
function openWorkspace() {
  progress('opened');
  let inviteRoom; try { inviteRoom = readInvite(location.href)?.roomId; } catch (failure) { error(failure.message); }
  let savedRoom;
  try { const saved = JSON.parse(sessionStorage.getItem(ROOM_CACHE)); if (saved?.resumeId === history.state?.rereResume && saved?.room?.roomId === inviteRoom && (saved.room.group&&saved.room.expiresAt===null||saved.room.expiresAt > Date.now())) savedRoom = saved.room; } catch {}
  if (savedRoom) roomAction(async () => {
    state.room = savedRoom;
    try { const restored = await (await api(roomPath(savedRoom) + '/resume', { method: 'POST', data: savedRoom.group ? profile.joinData(savedRoom.roomId) : {} })).json(); state.room = null; await enter(restored); }
    catch (failure) { const invite = location.href; state.room = null; const staleAutoRoom = savedRoom.localOnly && [401, 404].includes(failure.status); cleanup(t('尚未连接'), staleAutoRoom); if (staleAutoRoom) return; if (failure.status === 401 && savedRoom.role === 'guest') await openInitialInvite(invite); else throw failure; }
  });
  else if (inviteRoom) roomAction(() => openInitialInvite(location.href));
  else beginDiscovery();
}

function renderWebStandby() {
  const mode = !activeTab ? 'tab' : webStandby ? 'desktop' : '';
  document.body.toggleAttribute('data-web-standby', Boolean(mode));
  $('#tab-standby').hidden = mode !== 'tab';
  $('#desktop-standby').hidden = mode !== 'desktop';
}

if (desktopApp || !$('#tab-standby')) {
  // Earlier desktop builds ship their own workspace markup.
  activeTab = true;
  openWorkspace();
} else {
  const waiting = new AbortController();
  let releaseTab;
  webStandby = profile.read().webStandby === true;
  const standbyButton = $('#standby-for-desktop');
  standbyButton.hidden = !['Windows','Mac'].includes(deviceKind());
  standbyButton.addEventListener('click', () => {
    if (state.room || state.roomBusy || nearbyAction) return;
    webStandby = true;
    profile.save({...profile.read(),webStandby:true});
    clearTimeout(pairFallbackTimer);
    discardPairOffer();
    leavingNearby = nearby.stop();
    renderWebStandby();
  });
  $('#resume-web').addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    const button = event.currentTarget;
    await leavingNearby;
    webStandby = false;
    profile.save({...profile.read(),webStandby:false});
    nearby.resumeDiscovery();
    renderWebStandby();
    button.disabled = false;
    openWorkspace();
  });
  const startHere = () => {
    activeTab = true;
    webStandby = profile.read().webStandby === true;
    renderWebStandby();
    if (!webStandby) openWorkspace();
  };
  if (!navigator.locks) startHere();
  else {
    const hold = () => {
      if (waiting.signal.aborted) return;
      const lifetime = new Promise(resolve => { releaseTab = resolve; });
      startHere();
      return lifetime;
    };
    addEventListener('pagehide', () => { waiting.abort(); releaseTab?.(); }, {once:true});
    const lockName = 'warmdrop-transfer-tab';
    navigator.locks.request(lockName,{ifAvailable:true}, lock => {
      if (lock) return hold();
      if (!waiting.signal.aborted) renderWebStandby();
    }).then(() => {
      if (!activeTab && !waiting.signal.aborted) return navigator.locks.request(lockName,{signal:waiting.signal},hold);
    }).catch(() => {
      if (!waiting.signal.aborted && !activeTab) startHere();
    });
  }
}
document.addEventListener('visibilitychange', () => { if (activeTab && !webStandby && !document.hidden) { nearby.refresh(); if (!state.connected && (state.room?.localOnly || (!state.room && nearby.autoConnect))) schedulePairFallback(state.room); } });
window.addEventListener('hashchange', () => {
  const params = new URLSearchParams(location.hash.slice(1)), id = params.get('group') || params.get('room');
  if (!id) return;
  if (!state.room) roomAction(() => joinInvite(location.href));
  else if (state.room.roomId !== id) error(t('请先退出当前房间，再加入新的房间。'));
});
