/**
 * ScreenShare — Frontend Application
 * WebRTC peer-to-peer screen sharing via WebSocket signaling
 */

const App = (() => {

  // ── State ──────────────────────────────────────────────
  let ws = null;
  let myId = null;
  let localStream = null;
  let currentRoomId = null;
  let currentRole = null; // 'host' | 'viewer'
  let timerInterval = null;
  let startTime = null;
  let pendingJoinRoom = null;

  // WebRTC per-viewer connections (host side): viewerId → RTCPeerConnection
  const peerConnections = new Map();

  // Single peer connection (viewer side)
  let viewerPC = null;
  let hostId = null; // the host's ws ID we're talking to

  const ICE_SERVERS = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ]
  };

  // ── WebSocket ──────────────────────────────────────────
  function connectWS() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}`);

    ws.onopen = () => {
      setStatus(true);
    };

    ws.onclose = () => {
      setStatus(false);
      setTimeout(connectWS, 3000);
    };

    ws.onerror = () => {
      setStatus(false);
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      handleMessage(msg);
    };
  }

  function send(data) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }

  function setStatus(online) {
    const dot = document.querySelector('.status-dot');
    const txt = dot?.nextElementSibling;
    if (dot) dot.className = `status-dot ${online ? 'online' : 'offline'}`;
    if (txt) txt.textContent = online ? 'متصل' : 'غير متصل';
  }

  // ── Message Router ─────────────────────────────────────
  async function handleMessage(msg) {
    switch (msg.type) {

      case 'connected':
        myId = msg.id;
        break;

      case 'rooms':
        renderRooms(msg.rooms);
        break;

      case 'room-created':
        currentRoomId = msg.roomId;
        showLiveBroadcast();
        break;

      case 'viewer-joined':
        // Host: a new viewer connected → initiate WebRTC offer
        addViewerToList(msg.viewerId, msg.viewerName);
        await createOfferForViewer(msg.viewerId);
        break;

      case 'viewer-left':
        removeViewer(msg.viewerId);
        break;

      case 'joined-room':
        currentRoomId = msg.roomId;
        showWatchingView();
        break;

      case 'offer':
        // Viewer: receive offer from host
        await handleOffer(msg);
        break;

      case 'answer':
        // Host: receive answer from viewer
        await handleAnswer(msg);
        break;

      case 'ice-candidate':
        await handleIceCandidate(msg);
        break;

      case 'host-left':
        toast('انتهى البث');
        leaveRoom();
        break;

      case 'chat':
        appendChat(msg.from, msg.text, false);
        break;

      case 'error':
        toast(msg.message);
        break;
    }
  }

  // ── Host: WebRTC ───────────────────────────────────────
  async function createOfferForViewer(viewerId) {
    if (!localStream) return;

    const pc = new RTCPeerConnection(ICE_SERVERS);
    peerConnections.set(viewerId, pc);

    localStream.getTracks().forEach(track => pc.addTrack(track, localStream));

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        send({ type: 'ice-candidate', candidate: e.candidate, to: viewerId });
      }
    };

    pc.onconnectionstatechange = () => {
      updateViewerCount();
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: 'offer', sdp: pc.localDescription, to: viewerId });
  }

  async function handleAnswer(msg) {
    const pc = peerConnections.get(msg.from);
    if (pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    }
  }

  // ── Viewer: WebRTC ─────────────────────────────────────
  async function handleOffer(msg) {
    hostId = msg.from;

    viewerPC = new RTCPeerConnection(ICE_SERVERS);

    viewerPC.ontrack = (e) => {
      const video = document.getElementById('remote-video');
      video.srcObject = e.streams[0];
      document.getElementById('connecting-overlay').style.display = 'none';
    };

    viewerPC.onicecandidate = (e) => {
      if (e.candidate) {
        send({ type: 'ice-candidate', candidate: e.candidate });
      }
    };

    await viewerPC.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    const answer = await viewerPC.createAnswer();
    await viewerPC.setLocalDescription(answer);
    send({ type: 'answer', sdp: viewerPC.localDescription });
  }

  async function handleIceCandidate(msg) {
    const candidate = new RTCIceCandidate(msg.candidate);
    if (currentRole === 'host') {
      const from = msg.from;
      const pc = peerConnections.get(from);
      if (pc) await pc.addIceCandidate(candidate);
    } else {
      if (viewerPC) await viewerPC.addIceCandidate(candidate);
    }
  }

  // ── Rooms List ─────────────────────────────────────────
  function renderRooms(rooms) {
    const grid = document.getElementById('rooms-grid');
    const noRooms = document.getElementById('no-rooms');
    const countEl = document.getElementById('rooms-count');

    countEl.textContent = `${rooms.length} غرفة`;

    // Remove old cards (keep no-rooms div)
    grid.querySelectorAll('.room-card').forEach(el => el.remove());

    if (rooms.length === 0) {
      noRooms.style.display = '';
      return;
    }
    noRooms.style.display = 'none';

    rooms.forEach(room => {
      const card = document.createElement('div');
      card.className = 'room-card';
      card.dataset.roomId = room.id;

      const elapsed = formatElapsed(room.startTime);

      card.innerHTML = `
        <div class="rc-live">
          <span class="rc-live-dot"></span>
          <span class="rc-live-text">LIVE</span>
        </div>
        <div class="rc-name">${escHtml(room.name)}</div>
        <div class="rc-host">بواسطة ${escHtml(room.host)}</div>
        <div class="rc-footer">
          <span class="rc-viewers">👁 ${room.viewers} مشاهد</span>
          <span class="rc-time">${elapsed}</span>
          <button class="rc-join-btn" onclick="App.promptJoin('${room.id}','${escHtml(room.name)}','${escHtml(room.host)}')">انضم</button>
        </div>
      `;
      grid.appendChild(card);
    });
  }

  function formatElapsed(startTime) {
    const s = Math.floor((Date.now() - startTime) / 1000);
    if (s < 60) return `${s}ث`;
    if (s < 3600) return `${Math.floor(s/60)}د`;
    return `${Math.floor(s/3600)}س`;
  }

  // ── Navigation ─────────────────────────────────────────
  function showView(id) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(id).classList.add('active');
  }

  function goHome() {
    showView('view-home');
  }

  function showBroadcast() {
    showView('view-broadcast-setup');
    document.getElementById('host-name').focus();
  }

  function scrollToRooms() {
    document.getElementById('rooms-section').scrollIntoView({ behavior: 'smooth' });
  }

  function showLiveBroadcast() {
    showView('view-broadcasting');
    document.getElementById('live-room-name').textContent = document.getElementById('room-name').value || 'غرفتي';
    document.getElementById('live-room-id').textContent = currentRoomId;
    document.getElementById('room-link-text').textContent = `${location.host}?room=${currentRoomId}`;

    startTimer();

    // Mirror local stream to broadcast preview
    const prev = document.getElementById('broadcast-preview');
    if (localStream) prev.srcObject = localStream;
  }

  function showWatchingView() {
    showView('view-watching');
    document.getElementById('watch-room-name').textContent = pendingJoinRoom?.name || '';
    document.getElementById('connecting-overlay').style.display = 'flex';
  }

  // ── Screen Selection ────────────────────────────────────
  async function selectScreen() {
    try {
      if (localStream) localStream.getTracks().forEach(t => t.stop());
      localStream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always', frameRate: 30 },
        audio: true,
      });

      const prev = document.getElementById('local-preview');
      prev.srcObject = localStream;
      document.getElementById('preview-placeholder').style.display = 'none';
      document.getElementById('btn-go-live').disabled = false;

      localStream.getVideoTracks()[0].onended = () => {
        document.getElementById('btn-go-live').disabled = true;
        document.getElementById('preview-placeholder').style.display = 'flex';
        localStream = null;
      };

      toast('تم اختيار الشاشة ✓');
    } catch (e) {
      if (e.name !== 'NotAllowedError') toast('تعذر الوصول إلى الشاشة');
    }
  }

  async function startBroadcast() {
    if (!localStream) { toast('اختر الشاشة أولاً'); return; }
    currentRole = 'host';
    send({
      type: 'create-room',
      name: document.getElementById('room-name').value.trim() || 'غرفتي',
      hostName: document.getElementById('host-name').value.trim() || 'مضيف',
    });
  }

  function stopBroadcast() {
    if (localStream) localStream.getTracks().forEach(t => t.stop());
    peerConnections.forEach(pc => pc.close());
    peerConnections.clear();
    send({ type: 'leave' });
    clearInterval(timerInterval);
    currentRoomId = null; currentRole = null; localStream = null;
    goHome();
    toast('تم إيقاف البث');
  }

  // ── Viewer join ────────────────────────────────────────
  function promptJoin(roomId, name, host) {
    pendingJoinRoom = { id: roomId, name, host };
    document.getElementById('join-room-info').innerHTML =
      `<strong>${escHtml(name)}</strong><br>بواسطة ${escHtml(host)}`;
    showView('view-join');
    document.getElementById('viewer-name').focus();
  }

  function joinRoom() {
    if (!pendingJoinRoom) return;
    currentRole = 'viewer';
    send({
      type: 'join-room',
      roomId: pendingJoinRoom.id,
      viewerName: document.getElementById('viewer-name').value.trim() || 'مشاهد',
    });
  }

  function leaveRoom() {
    if (viewerPC) { viewerPC.close(); viewerPC = null; }
    send({ type: 'leave' });
    currentRoomId = null; currentRole = null; pendingJoinRoom = null;
    const rv = document.getElementById('remote-video');
    if (rv) rv.srcObject = null;
    goHome();
  }

  // ── Viewer list (host side) ────────────────────────────
  function addViewerToList(viewerId, viewerName) {
    const list = document.getElementById('viewers-list');
    const li = document.createElement('li');
    li.className = 'viewer-item';
    li.dataset.viewerId = viewerId;
    li.textContent = viewerName;
    list.appendChild(li);
    updateViewerCount();
  }

  function removeViewer(viewerId) {
    const pc = peerConnections.get(viewerId);
    if (pc) { pc.close(); peerConnections.delete(viewerId); }
    document.querySelector(`[data-viewer-id="${viewerId}"]`)?.remove();
    updateViewerCount();
  }

  function updateViewerCount() {
    const count = document.querySelectorAll('.viewer-item').length;
    const el = document.getElementById('live-viewers');
    if (el) el.textContent = count;
    const lc = document.getElementById('viewers-list-count');
    if (lc) lc.textContent = `(${count})`;
  }

  // ── Timer ──────────────────────────────────────────────
  function startTimer() {
    startTime = Date.now();
    clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      const s = Math.floor((Date.now() - startTime) / 1000);
      const m = String(Math.floor(s / 60)).padStart(2, '0');
      const sec = String(s % 60).padStart(2, '0');
      const el = document.getElementById('live-timer');
      if (el) el.textContent = `${m}:${sec}`;
    }, 1000);
  }

  // ── Chat ───────────────────────────────────────────────
  function sendChat() {
    const input = document.getElementById('chat-input-host');
    const text = input.value.trim();
    if (!text) return;
    const name = document.getElementById('host-name')?.value || 'المضيف';
    send({ type: 'chat', text, name });
    appendChat(name, text, true, 'chat-messages');
    input.value = '';
  }

  function sendChatViewer() {
    const input = document.getElementById('chat-input-viewer');
    const text = input.value.trim();
    if (!text) return;
    const name = document.getElementById('viewer-name')?.value || 'مشاهد';
    send({ type: 'chat', text, name });
    appendChat(name, text, true, 'chat-messages-viewer');
    input.value = '';
  }

  function appendChat(from, text, isMe, containerId) {
    // Pick right container based on active view
    const id = containerId || (currentRole === 'host' ? 'chat-messages' : 'chat-messages-viewer');
    const container = document.getElementById(id);
    if (!container) return;
    const div = document.createElement('div');
    div.className = `chat-msg${isMe ? ' me' : ''}`;
    div.innerHTML = `<div class="chat-msg-name">${escHtml(from)}</div><div class="chat-msg-text">${escHtml(text)}</div>`;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
  }

  // ── Utils ──────────────────────────────────────────────
  function copyLink() {
    const link = `${location.origin}?room=${currentRoomId}`;
    navigator.clipboard.writeText(link).then(() => toast('تم نسخ الرابط ✓'));
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function escHtml(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // ── Deep link: ?room=ID ────────────────────────────────
  function checkDeepLink() {
    const params = new URLSearchParams(location.search);
    const roomId = params.get('room');
    if (roomId) {
      // Wait for rooms list then auto-prompt join
      setTimeout(() => {
        const card = document.querySelector(`[data-room-id="${roomId}"]`);
        if (card) card.querySelector('.rc-join-btn')?.click();
        else toast('الغرفة غير موجودة أو انتهت');
      }, 1200);
    }
  }

  // ── Init ───────────────────────────────────────────────
  function init() {
    connectWS();
    checkDeepLink();
  }

  init();

  return {
    showBroadcast,
    scrollToRooms,
    goHome,
    selectScreen,
    startBroadcast,
    stopBroadcast,
    promptJoin,
    joinRoom,
    leaveRoom,
    sendChat,
    sendChatViewer,
    copyLink,
  };

})();
