const express = require('express');
const { WebSocketServer } = require('ws');
const { createServer } = require('http');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, 'public')));

// rooms[roomId] = { host: ws, viewers: Set<ws>, meta: { name, id, startTime, viewers } }
const rooms = new Map();
// clients[ws] = { id, roomId, role }
const clients = new WeakMap();

function broadcast(ws, data) {
  ws.send(JSON.stringify(data));
}

function getRoomsPublicList() {
  const list = [];
  rooms.forEach((room, id) => {
    list.push({
      id,
      name: room.meta.name,
      host: room.meta.hostName,
      viewers: room.viewers.size,
      startTime: room.meta.startTime,
    });
  });
  return list;
}

function notifyAll(data) {
  const msg = JSON.stringify(data);
  wss.clients.forEach(client => {
    if (client.readyState === 1) client.send(msg);
  });
}

wss.on('connection', (ws) => {
  const clientId = uuidv4();
  clients.set(ws, { id: clientId, roomId: null, role: null });

  broadcast(ws, { type: 'connected', id: clientId });
  broadcast(ws, { type: 'rooms', rooms: getRoomsPublicList() });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const client = clients.get(ws);

    switch (msg.type) {

      case 'create-room': {
        const roomId = uuidv4().slice(0, 8);
        const room = {
          host: ws,
          viewers: new Set(),
          meta: {
            name: msg.name || 'شاشة بدون اسم',
            hostName: msg.hostName || 'مجهول',
            startTime: Date.now(),
          }
        };
        rooms.set(roomId, room);
        client.roomId = roomId;
        client.role = 'host';
        broadcast(ws, { type: 'room-created', roomId });
        notifyAll({ type: 'rooms', rooms: getRoomsPublicList() });
        break;
      }

      case 'join-room': {
        const room = rooms.get(msg.roomId);
        if (!room) {
          broadcast(ws, { type: 'error', message: 'الغرفة غير موجودة' });
          return;
        }
        client.roomId = msg.roomId;
        client.role = 'viewer';
        room.viewers.add(ws);

        // Tell host a viewer joined
        broadcast(room.host, {
          type: 'viewer-joined',
          viewerId: clientId,
          viewerName: msg.viewerName || 'مشاهد',
        });

        broadcast(ws, { type: 'joined-room', roomId: msg.roomId });
        notifyAll({ type: 'rooms', rooms: getRoomsPublicList() });
        break;
      }

      // WebRTC signaling — relay between host and viewer
      case 'offer': {
        const room = rooms.get(client.roomId);
        if (!room) return;
        // host sends offer to a specific viewer
        room.viewers.forEach(viewer => {
          const v = clients.get(viewer);
          if (v && v.id === msg.to) {
            broadcast(viewer, { type: 'offer', sdp: msg.sdp, from: clientId });
          }
        });
        break;
      }

      case 'answer': {
        const room = rooms.get(client.roomId);
        if (!room) return;
        // viewer sends answer back to host
        broadcast(room.host, { type: 'answer', sdp: msg.sdp, from: clientId });
        break;
      }

      case 'ice-candidate': {
        const room = rooms.get(client.roomId);
        if (!room) return;
        if (client.role === 'host') {
          // send to specific viewer
          room.viewers.forEach(viewer => {
            const v = clients.get(viewer);
            if (v && v.id === msg.to) {
              broadcast(viewer, { type: 'ice-candidate', candidate: msg.candidate });
            }
          });
        } else {
          // viewer sends to host
          broadcast(room.host, { type: 'ice-candidate', candidate: msg.candidate, from: clientId });
        }
        break;
      }

      case 'leave': {
        handleLeave(ws, client);
        break;
      }

      case 'chat': {
        const room = rooms.get(client.roomId);
        if (!room) return;
        const chatMsg = { type: 'chat', from: msg.name || 'مجهول', text: msg.text, ts: Date.now() };
        broadcast(room.host, chatMsg);
        room.viewers.forEach(v => broadcast(v, chatMsg));
        break;
      }
    }
  });

  ws.on('close', () => {
    const client = clients.get(ws);
    if (client) handleLeave(ws, client);
  });
});

function handleLeave(ws, client) {
  const { roomId, role } = client;
  if (!roomId) return;
  const room = rooms.get(roomId);
  if (!room) return;

  if (role === 'host') {
    // notify all viewers
    room.viewers.forEach(viewer => {
      broadcast(viewer, { type: 'host-left' });
    });
    rooms.delete(roomId);
  } else {
    room.viewers.delete(ws);
    broadcast(room.host, { type: 'viewer-left', viewerId: client.id });
  }
  client.roomId = null;
  notifyAll({ type: 'rooms', rooms: getRoomsPublicList() });
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`ScreenShare server running on http://localhost:${PORT}`);
});
