const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));

// rooms[code] = { players: [{id, name, receiver}], hostId, drawn: false, order: [] }
const rooms = {};

function genCode() {
  let code;
  do {
    code = Math.random().toString(36).substring(2, 6).toUpperCase();
  } while (rooms[code]);
  return code;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

io.on('connection', (socket) => {
  console.log('connect:', socket.id);

  socket.on('createRoom', ({ name }, cb) => {
    const code = genCode();
    rooms[code] = {
      hostId: socket.id,
      players: [{ id: socket.id, name, receiver: null }],
      drawn: false,
    };
    socket.join(code);
    socket.data.room = code;
    cb({ ok: true, code, players: rooms[code].players.map(p => p.name) });
  });

  socket.on('joinRoom', ({ code, name }, cb) => {
    code = (code || '').toUpperCase().trim();
    const room = rooms[code];
    if (!room) return cb({ ok: false, error: 'Комната не найдена' });
    if (room.drawn) return cb({ ok: false, error: 'Жеребьёвка уже прошла' });
    if (room.players.some(p => p.name.toLowerCase() === name.toLowerCase()))
      return cb({ ok: false, error: 'Такое имя уже есть' });
    if (room.players.length >= 30) return cb({ ok: false, error: 'Комната переполнена' });

    room.players.push({ id: socket.id, name, receiver: null });
    socket.join(code);
    socket.data.room = code;

    const names = room.players.map(p => p.name);
    io.to(code).emit('playersUpdate', names);
    cb({ ok: true, code, players: names });
  });

  socket.on('draw', (_, cb) => {
    const code = socket.data.room;
    const room = rooms[code];
    if (!room) return cb({ ok: false, error: 'Комната не найдена' });
    if (room.hostId !== socket.id) return cb({ ok: false, error: 'Только организатор может провести жеребьёвку' });
    if (room.players.length < 3) return cb({ ok: false, error: 'Нужно минимум 3 участника' });

    const shuffled = shuffle(room.players);
    room.players.forEach((p, i) => {
      // каждый дарит следующему по сдвигу, никто не дарит себе
      p.receiver = shuffled[(i + 1) % shuffled.length].name;
    });
    room.drawn = true;

    // каждому отправляем только его получателя
    room.players.forEach(p => {
      io.to(p.id).emit('yourReceiver', { giver: p.name, receiver: p.receiver });
    });
    io.to(code).emit('drawn');
    cb({ ok: true });
  });

  socket.on('disconnect', () => {
    const code = socket.data.room;
    if (!code || !rooms[code]) return;
    const room = rooms[code];
    if (room.drawn) return; // после жеребьёвки комнату не рушим — пусть висит
    room.players = room.players.filter(p => p.id !== socket.id);
    if (room.players.length === 0) {
      delete rooms[code];
    } else {
      const names = room.players.map(p => p.name);
      io.to(code).emit('playersUpdate', names);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Santa server on port', PORT));