# ScreenShare 🔴

بث شاشتك مباشرة مع أي شخص في العالم. بدون تسجيل. بدون تثبيت.

## التقنيات المستخدمة

- **WebRTC** — بث الفيديو مباشرة بين المتصفحات (Peer-to-Peer)
- **WebSocket** — signaling server للتنسيق بين المستخدمين
- **Node.js + Express** — السيرفر
- **getDisplayMedia API** — لالتقاط شاشة المستخدم

## كيفية التشغيل

### 1. تثبيت المتطلبات
```bash
npm install
```

### 2. تشغيل السيرفر
```bash
npm start
```

### 3. افتح المتصفح على
```
http://localhost:3000
```

## هيكل المشروع

```
screenshare/
├── server.js          # WebSocket signaling server + Express
├── public/
│   ├── index.html     # الواجهة الرئيسية
│   ├── style.css      # التصميم
│   └── app.js         # WebRTC logic + WebSocket client
├── package.json
└── README.md
```

## كيف يعمل

```
المضيف                    السيرفر                   المشاهد
  │                          │                          │
  ├─ create-room ───────────►│                          │
  │◄─ room-created ──────────┤                          │
  │                          │◄─────────── join-room ───┤
  │◄─ viewer-joined ─────────┤                          │
  ├─ offer (SDP) ───────────►│──────────────► offer ───►┤
  │                          │◄──────────── answer ─────┤
  │◄─ answer ────────────────┤                          │
  │←══════════════ WebRTC Stream (P2P) ════════════════►│
```

1. المضيف يختار شاشته ويفتح غرفة
2. السيرفر يعطيه room ID
3. المشاهد يدخل room ID → ينضم
4. السيرفر يرسل للمضيف "viewer joined"
5. المضيف يرسل WebRTC Offer → السيرفر يوصله للمشاهد
6. المشاهد يرد بـ Answer → بدأ البث المباشر P2P

## النشر على الإنترنت (Production)

### على Railway / Render / Fly.io
```bash
# تأكد من أن PORT يُقرأ من environment
# السيرفر جاهز لذلك: process.env.PORT || 3000
```

### HTTPS مطلوب
`getDisplayMedia` لا يعمل إلا على HTTPS أو localhost.
استخدم Nginx مع Let's Encrypt أو أي hosting يدعم SSL تلقائياً.

### TURN Server (للشبكات الصعبة)
لو المستخدمون خلف NAT صعب، أضف TURN server:
```javascript
// في app.js — ICE_SERVERS
{ urls: 'turn:your-turn-server.com', username: '...', credential: '...' }
```
خدمات مجانية: Metered.ca, Xirsys
