const { Server } = require('socket.io');

let io = null;

// ── In-memory state for Virtual Classroom rooms ───────────────────────────────
// roomId → { hostSocketId, hostUserId, hostName, startedAt, waitingList, participants, raisedHands, syncTimer }
const rooms = new Map();

// socketId → { userId, name, role, appRole, roomId }
const socketUsers = new Map();

const LARGE_ROOM_THRESHOLD = 25;

// ── Helpers for Virtual Classroom ──────────────────────────────────────────
function getRoomParticipants(roomId) {
  const room = rooms.get(roomId);
  if (!room) return [];
  return Array.from(room.participants.entries()).map(([socketId, u]) => ({ socketId, ...u }));
}

function scheduleParticipantsBroadcast(roomId) {
  const room = rooms.get(roomId);
  if (!room || room.syncTimer) return;
  room.syncTimer = setTimeout(() => {
    const current = rooms.get(roomId);
    if (!current) return;
    current.syncTimer = null;
    if (!io) return;
    const participants = getRoomParticipants(roomId);
    io.to(roomId).emit('room-participants-sync', {
      participants,
      count: participants.length,
    });
  }, 1500);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  });
  return out;
}

async function resolveMeetingAndAccess(roomId, user) {
  const LiveMeeting = require('../models/LiveMeeting');
  const { findMeetingByRoomOrId, checkMeetingAccess, ensureMeetingRoomLink } = require('../utils/meetingAccess');

  const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(roomId))
    .populate('classroom', 'name code students instructors createdBy status');

  if (!meeting) {
    return { meeting: null, allowed: user?.role === 'staff', isHost: user?.role === 'staff' };
  }

  await ensureMeetingRoomLink(meeting);

  if (meeting.status === 'cancelled' || meeting.status === 'ended') {
    return { meeting, cancelledOrEnded: true, allowed: false, isHost: false };
  }

  // Check against User schema conventions ('admin', 'superadmin', 'faculty', 'student')
  const syntheticUser = {
    _id: user.userId,
    role: user.appRole || (user.role === 'staff' ? 'admin' : 'student'),
  };

  const access = await checkMeetingAccess(meeting, syntheticUser, {
    classroomDoc: meeting.classroom && meeting.classroom._id ? meeting.classroom : undefined,
  });

  return { meeting, ...access };
}

function cleanupSocket(socket, roomId) {
  const room = rooms.get(roomId);
  if (!room) return;

  const participant = room.participants.get(socket.id);
  const name = participant?.name || socketUsers.get(socket.id)?.name || socket.data?.user?.name;
  const departedRole = participant?.role || socket.data?.user?.role;

  room.participants.delete(socket.id);
  room.waitingList = room.waitingList.filter((w) => w.socketId !== socket.id);
  socket.leave(roomId);

  const sizeAfter = room.participants.size;
  if (sizeAfter < LARGE_ROOM_THRESHOLD || departedRole === 'staff') {
    socket.to(roomId).emit('user-left', {
      socketId: socket.id,
      name,
      silent: sizeAfter >= LARGE_ROOM_THRESHOLD,
    });
  } else {
    if (room.hostSocketId && room.hostSocketId !== socket.id) {
      io.to(room.hostSocketId).emit('user-left', { socketId: socket.id, name, silent: true });
    }
    scheduleParticipantsBroadcast(roomId);
  }

  // If the host disconnected, start a 120s grace period instead of immediately ending the meeting
  if (room.hostSocketId === socket.id) {
    room.hostSocketId = null;
    console.log(`[Socket.io] Host disconnected from room ${roomId}. Starting 120s grace period.`);
    io.to(roomId).emit('host-reconnecting', { gracePeriodSec: 120 });

    if (room.hostDisconnectTimeout) {
      clearTimeout(room.hostDisconnectTimeout);
    }

    room.hostDisconnectTimeout = setTimeout(async () => {
      try {
        const LiveMeeting = require('../models/LiveMeeting');
        const Attendance = require('../models/Attendance');
        const { findMeetingByRoomOrId } = require('../utils/meetingAccess');

        const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(roomId));
        if (!meeting || meeting.status !== 'live') {
          // Do not terminate a scheduled/pre-class meeting if the host simply closed preview early
          const current = rooms.get(roomId);
          if (current && !current.hostSocketId && current.participants.size === 0) {
            if (current.syncTimer) clearTimeout(current.syncTimer);
            rooms.delete(roomId);
          }
          return;
        }

        console.log(`[Socket.io] Host grace period expired for live room ${roomId}. Ending meeting.`);
        io.to(roomId).emit('meeting-ended');
        const expiringRoom = rooms.get(roomId);
        if (expiringRoom?.syncTimer) clearTimeout(expiringRoom.syncTimer);
        rooms.delete(roomId);

        const endedAt = new Date();
        const updatedAttendees = (meeting.attendees || []).map((att) => {
          const plain = typeof att.toObject === 'function' ? att.toObject() : { ...att };
          const leftAt = plain.leftAt || endedAt;
          const joinedAt = plain.joinedAt || endedAt;
          const duration = plain.leftAt && typeof plain.duration === 'number'
            ? plain.duration
            : Math.max(0, Math.round((new Date(leftAt).getTime() - new Date(joinedAt).getTime()) / 60000));
          return { ...plain, joinedAt, leftAt, duration };
        });

        await LiveMeeting.updateOne(
          { _id: meeting._id },
          { $set: { status: 'ended', endedAt, attendees: updatedAttendees } }
        );

        const ops = updatedAttendees
          .filter((a) => a.student)
          .map((a) => ({
            updateOne: {
              filter: { meeting: meeting._id, student: a.student._id || a.student },
              update: {
                $set: {
                  classroom: meeting.classroom,
                  date: meeting.scheduledAt || a.joinedAt || endedAt,
                  status: a.duration >= 1 ? 'present' : 'late',
                  markedBy: 'auto',
                  joinedAt: a.joinedAt,
                  leftAt: a.leftAt,
                  duration: a.duration,
                }
              },
              upsert: true,
            }
          }));

        if (ops.length > 0) {
          await Attendance.bulkWrite(ops, { ordered: false });
        }
      } catch (err) {
        console.error('[Socket cleanupSocket Error] Could not update meeting status to ended:', err.message);
      }
    }, 120000);
  }

  // Prune room from memory if empty and no host grace timer is active
  if (room.participants.size === 0 && room.waitingList.length === 0 && !room.hostSocketId && !room.hostDisconnectTimeout) {
    if (room.syncTimer) clearTimeout(room.syncTimer);
    rooms.delete(roomId);
  }
}

// ── Build the same allowed-origins list that app.js uses ─────────────────────
function buildAllowedOrigins() {
  const rawOrigins = process.env.CLIENT_URL || '';
  const origins = rawOrigins
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (process.env.NODE_ENV !== 'production') {
    ['http://localhost:3000', 'http://localhost:5173',
      'http://localhost:8080', 'http://localhost:8081'].forEach((o) => {
        if (!origins.includes(o)) origins.push(o);
      });
  }
  return origins;
}

function socketCorsOrigin(origin, callback) {
  if (!origin) return callback(null, true);

  const allowed = buildAllowedOrigins();
  if (allowed.includes(origin)) return callback(null, true);

  if (origin === 'http://localhost' || origin === 'https://localhost' || origin.startsWith('capacitor://')) {
    return callback(null, true);
  }

  if (/^https:\/\/(www\.)?axonmedacademy\.com$/.test(origin) ||
    /^https:\/\/[a-zA-Z0-9-]+\.axonmedacademy\.com$/.test(origin)) {
    return callback(null, true);
  }

  if (/^https:\/\/[a-zA-Z0-9-]+\.vercel\.app$/.test(origin) ||
    /^https:\/\/[a-zA-Z0-9-]+-[a-zA-Z0-9]+-[a-zA-Z0-9]+\.vercel\.app$/.test(origin)) {
    return callback(null, true);
  }

  console.error(`[Socket.io CORS] BLOCKED: ${origin}`);
  return callback(new Error(`Origin ${origin} is not allowed`));
}

const initSocket = (server) => {
  io = new Server(server, {
    cors: {
      origin: socketCorsOrigin,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      credentials: true
    },
    pingTimeout: 120000,
    pingInterval: 25000,
  });

  console.log('[Socket.io] Realtime Server initialized');

  // ── Authentication Middleware (JWT auth OR HttpOnly cookie fallback) ───────
  io.use(async (socket, next) => {
    const guestUser = () => ({
      userId: `guest_${socket.id}`,
      name: socket.handshake.auth?.guestName || 'Guest User',
      role: 'student',
      appRole: 'guest',
    });

    try {
      const jwt = require('jsonwebtoken');
      const User = require('../models/User');
      const Session = require('../models/Session');

      const cookies = parseCookies(socket.handshake.headers?.cookie);
      const token = socket.handshake.auth?.token || cookies.accessToken || null;
      let user = null;

      if (token) {
        try {
          const decoded = jwt.verify(
            token,
            process.env.JWT_ACCESS_SECRET || 'local_access_secret_for_development_purposes_only_12345'
          );
          user = await User.findById(decoded.id).select('fullName role isActive isVerified');
        } catch (jwtErr) {
          // Fall back to persistent session cookie below if accessToken is expired or invalid
        }
      }

      if (!user && cookies.session) {
        const tokenHash = Session.hashToken(cookies.session);
        const sess = await Session.findOne({
          tokenHash,
          expiresAt: { $gt: new Date() },
        }).populate('user', 'fullName role isActive isVerified');
        if (sess && sess.user) {
          user = sess.user;
        }
      }

      if (!user) {
        socket.data.user = guestUser();
        return next();
      }

      socket.data.user = {
        userId: user._id.toString(),
        name: user.fullName,
        role: user.role === 'student' ? 'student' : 'staff',
        appRole: user.role,
      };
      next();
    } catch (err) {
      console.warn('[Socket Auth Warning] Failed to authenticate socket connection. Fallback to guest:', err.message);
      socket.data.user = guestUser();
      next();
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    console.log(`[Socket.io] User connected: ${user.name} (${user.role}) — ${socket.id}`);

    // ==================== EXISTENT PLATFORM EVENTS ====================
    socket.on('join_room', (roomId) => {
      socket.join(roomId);
    });

    socket.on('join_live_room', (roomId) => {
      const liveRoom = `live:${roomId}`;
      socket.join(liveRoom);
    });

    socket.on('live_chat_message', (data) => {
      if (!data?.roomId || !data?.message) return;
      const liveRoom = `live:${data.roomId}`;
      socket.to(liveRoom).emit('live_chat_message', {
        message: data.message,
        sender: data.sender,
        createdAt: new Date().toISOString()
      });
    });

    socket.on('raise_hand', (data) => {
      if (!data?.roomId || !data?.sender) return;
      const liveRoom = `live:${data.roomId}`;
      socket.to(liveRoom).emit('student_raised_hand', {
        sender: data.sender,
        reason: data.reason || 'Requesting attention',
        timestamp: new Date().toISOString()
      });
    });

    socket.on('proctor_incident', (data) => {
      console.log('[Socket.io] AI proctoring flag received:', data);
      socket.to(data.roomId).emit('proctor_flag_alert', data);
    });

    socket.on('join_user_room', (userId) => {
      if (!userId) return;
      socket.join(userId);
    });

    socket.on('send_private_message', async (data) => {
      try {
        if (!data?.receiverId || !data?.message || !data?.senderId) return;

        const Message = require('../models/Message');
        const newMessage = await Message.create({
          senderId: data.senderId,
          receiverId: data.receiverId,
          message: data.message
        });

        await newMessage.populate('senderId', 'fullName email role');
        await newMessage.populate('receiverId', 'fullName email role');

        const messageData = {
          _id: newMessage._id,
          senderId: newMessage.senderId,
          receiverId: newMessage.receiverId,
          message: newMessage.message,
          createdAt: newMessage.createdAt,
          updatedAt: newMessage.updatedAt
        };

        socket.to(data.receiverId).emit('receive_private_message', messageData);
        socket.emit('receive_private_message', messageData);
      } catch (error) {
        console.error('[Socket.io] Error sending private message:', error);
      }
    });

    // ==================== VIRTUAL CLASSROOM EVENTS ====================
    // ── STAFF: Create or re-join own room
    socket.on('staff-create-room', async ({ roomId }, cb) => {
      if (user.role !== 'staff') return cb?.({ error: 'Not authorized' });
      if (!roomId) return cb?.({ error: 'Room ID is required' });

      try {
        const LiveMeeting = require('../models/LiveMeeting');
        const { findMeetingByRoomOrId, ensureMeetingRoomLink } = require('../utils/meetingAccess');
        const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(roomId))
          .populate('classroom', 'students instructors createdBy');

        if (meeting) {
          await ensureMeetingRoomLink(meeting);
          if (meeting.status === 'cancelled' || meeting.status === 'ended') {
            return cb?.({ error: 'This class has ended or been cancelled.' });
          }
          // Automatically mark scheduled class live when staff opens the live session
          if (meeting.status === 'scheduled' || meeting.status === 'waiting') {
            const startedAt = new Date();
            await LiveMeeting.updateOne(
              { _id: meeting._id },
              { $set: { status: 'live', startedAt } }
            );
            try {
              const clsId = meeting.classroom?._id || meeting.classroom;
              if (clsId) {
                io.to(`classroom:${clsId}`).emit('meeting:live', {
                  meetingId: meeting._id,
                  title: meeting.title,
                  roomId: meeting.roomId,
                  meetingLink: meeting.meetingLink || `/live/${meeting.roomId}`,
                });
              }
            } catch (_) {}
          }
        }
      } catch (err) {
        console.warn('[Socket staff-create-room] Meeting status sync warning:', err.message);
      }

      if (!rooms.has(roomId)) {
        rooms.set(roomId, {
          hostSocketId: socket.id,
          hostUserId: user.userId,
          hostName: user.name,
          startedAt: new Date(),
          waitingList: [],
          participants: new Map(),
          raisedHands: [],
          syncTimer: null,
        });
      } else {
        const room = rooms.get(roomId);
        if (room.hostDisconnectTimeout) {
          clearTimeout(room.hostDisconnectTimeout);
          room.hostDisconnectTimeout = null;
          console.log(`[Socket.io] Host reconnected to room ${roomId}. Cancelled termination grace period timer.`);
          io.to(roomId).emit('host-reconnected');
        }
        room.hostSocketId = socket.id;
        room.hostUserId = user.userId;
        room.hostName = user.name;
        if (!room.startedAt) room.startedAt = new Date();

        room.waitingList.forEach((w) => {
          socket.emit('join-request', {
            socketId: w.socketId,
            userId: w.userId,
            name: w.name
          });
        });
      }

      const room = rooms.get(roomId);
      // Remove any previous stale socket for the same host userId
      for (const [sid, p] of room.participants.entries()) {
        if (p.userId === user.userId && sid !== socket.id) {
          room.participants.delete(sid);
        }
      }

      socket.join(roomId);
      room.participants.set(socket.id, { userId: user.userId, name: user.name, role: 'staff' });
      socketUsers.set(socket.id, { ...user, roomId });

      const existingParticipants = getRoomParticipants(roomId);
      socket.to(roomId).emit('user-joined', {
        socketId: socket.id,
        userId: user.userId,
        name: user.name,
        role: 'staff',
      });

      cb?.({ roomId, participants: existingParticipants, raisedHands: room.raisedHands || [] });
    });

    // ── STUDENT / HOST: Request to join (verifies enrollment against classroom)
    socket.on('student-request-join', async ({ roomId }, cb) => {
      if (!roomId) return cb?.({ error: 'Room ID is required.' });

      if (!user.userId || String(user.userId).startsWith('guest_')) {
        return cb?.({ error: 'Authentication required. Please log in to join this class.' });
      }

      try {
        const access = await resolveMeetingAndAccess(roomId, user);
        if (access.cancelledOrEnded) {
          return cb?.({ error: 'This live class has already ended or been cancelled.' });
        }
        if (access.meeting && !access.allowed) {
          return cb?.({ error: 'You are not enrolled in this classroom.' });
        }
        if (!access.meeting && user.role !== 'staff') {
          return cb?.({ error: 'Class not found.' });
        }
      } catch (err) {
        console.error('[Socket student-request-join Error]:', err.message);
        return cb?.({ error: 'Failed to verify class enrollment.' });
      }

      let room = rooms.get(roomId);
      if (!room) {
        rooms.set(roomId, {
          hostSocketId: null,
          hostUserId: null,
          hostName: null,
          startedAt: null,
          waitingList: [],
          participants: new Map(),
          raisedHands: [],
          syncTimer: null,
        });
        room = rooms.get(roomId);
      }

      socketUsers.set(socket.id, { ...user, roomId });
      const existing = getRoomParticipants(roomId);
      socket.emit('admitted', { roomId, existingParticipants: existing });
      return cb?.({ status: 'admitted', existingParticipants: existing });
    });

    // ── STAFF: Admit student
    socket.on('admit-student', ({ roomId, targetSocketId }) => {
      if (user.role !== 'staff') return;
      const room = rooms.get(roomId);
      if (!room) return;

      room.waitingList = room.waitingList.filter((w) => w.socketId !== targetSocketId);
      const existing = getRoomParticipants(roomId);
      io.to(targetSocketId).emit('admitted', { roomId, existingParticipants: existing });
    });

    // ── STAFF: Reject student
    socket.on('reject-student', ({ roomId, targetSocketId }) => {
      if (user.role !== 'staff') return;
      const room = rooms.get(roomId);
      if (!room) return;
      room.waitingList = room.waitingList.filter((w) => w.socketId !== targetSocketId);
      io.to(targetSocketId).emit('rejected');
    });

    // ── STUDENT: Join room after admission (scalable for 200+ concurrent viewers)
    socket.on('join-room', async ({ roomId }, cb) => {
      if (!roomId) return cb?.({ error: 'Room ID is required' });
      if (!user.userId || String(user.userId).startsWith('guest_')) {
        return cb?.({ error: 'Authentication required' });
      }

      const access = await resolveMeetingAndAccess(roomId, user);
      if (access.cancelledOrEnded) {
        return cb?.({ error: 'This live class has already ended.' });
      }
      if (access.meeting && !access.allowed) {
        return cb?.({ error: 'You are not enrolled in this classroom.' });
      }

      let room = rooms.get(roomId);
      if (!room) {
        rooms.set(roomId, {
          hostSocketId: null,
          hostUserId: null,
          hostName: null,
          startedAt: null,
          waitingList: [],
          participants: new Map(),
          raisedHands: [],
          syncTimer: null,
        });
        room = rooms.get(roomId);
      }

      // Deduplicate stale reconnect sockets for the same userId
      for (const [sid, p] of room.participants.entries()) {
        if (p.userId === user.userId && sid !== socket.id) {
          room.participants.delete(sid);
        }
      }

      socket.join(roomId);
      room.participants.set(socket.id, { userId: user.userId, name: user.name, role: user.role });

      const su = socketUsers.get(socket.id);
      if (su) su.roomId = roomId;
      else socketUsers.set(socket.id, { ...user, roomId });

      const existingParticipants = getRoomParticipants(roomId);
      const roomSize = existingParticipants.length;

      if (roomSize <= LARGE_ROOM_THRESHOLD || user.role === 'staff') {
        socket.to(roomId).emit('user-joined', {
          socketId: socket.id,
          userId: user.userId,
          name: user.name,
          role: user.role,
          silent: roomSize > LARGE_ROOM_THRESHOLD,
        });
      } else {
        // High-concurrency optimization: notify host directly and batch participant list sync every 1.5s
        if (room.hostSocketId && room.hostSocketId !== socket.id) {
          io.to(room.hostSocketId).emit('user-joined', {
            socketId: socket.id,
            userId: user.userId,
            name: user.name,
            role: user.role,
            silent: true,
          });
        }
        scheduleParticipantsBroadcast(roomId);
      }

      cb?.({ existingParticipants, raisedHands: room.raisedHands || [] });
    });

    // ── STAFF: Kick a participant
    socket.on('kick-participant', ({ roomId, targetSocketId }) => {
      if (user.role !== 'staff') return;
      const room = rooms.get(roomId);
      if (!room) return;

      io.to(targetSocketId).emit('kicked');
      const targetSocket = io.sockets.sockets.get(targetSocketId);
      if (targetSocket) cleanupSocket(targetSocket, roomId);
    });

    // ── Leave room
    socket.on('leave-room', ({ roomId }) => cleanupSocket(socket, roomId));

    // ── Staff ends meeting
    socket.on('end-meeting', async ({ roomId }) => {
      if (user.role !== 'staff') return;
      io.to(roomId).emit('meeting-ended');
      const closingRoom = rooms.get(roomId);
      if (closingRoom?.syncTimer) clearTimeout(closingRoom.syncTimer);
      if (closingRoom?.hostDisconnectTimeout) clearTimeout(closingRoom.hostDisconnectTimeout);
      rooms.delete(roomId);

      try {
        const LiveMeeting = require('../models/LiveMeeting');
        const Attendance = require('../models/Attendance');
        const { findMeetingByRoomOrId } = require('../utils/meetingAccess');

        const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(roomId));
        if (meeting) {
          const endedAt = new Date();
          const updatedAttendees = (meeting.attendees || []).map((att) => {
            const plain = typeof att.toObject === 'function' ? att.toObject() : { ...att };
            const leftAt = plain.leftAt || endedAt;
            const joinedAt = plain.joinedAt || endedAt;
            const duration = plain.leftAt && typeof plain.duration === 'number'
              ? plain.duration
              : Math.max(0, Math.round((new Date(leftAt).getTime() - new Date(joinedAt).getTime()) / 60000));
            return { ...plain, joinedAt, leftAt, duration };
          });

          await LiveMeeting.updateOne(
            { _id: meeting._id },
            { $set: { status: 'ended', endedAt, attendees: updatedAttendees } }
          );

          const ops = updatedAttendees
            .filter((a) => a.student)
            .map((a) => ({
              updateOne: {
                filter: { meeting: meeting._id, student: a.student._id || a.student },
                update: {
                  $set: {
                    classroom: meeting.classroom,
                    date: meeting.scheduledAt || a.joinedAt || endedAt,
                    status: a.duration >= 1 ? 'present' : 'late',
                    markedBy: 'auto',
                    joinedAt: a.joinedAt,
                    leftAt: a.leftAt,
                    duration: a.duration,
                  }
                },
                upsert: true,
              }
            }));

          if (ops.length > 0) {
            await Attendance.bulkWrite(ops, { ordered: false });
          }

          if (meeting.classroom) {
            io.to(`classroom:${meeting.classroom}`).emit('meeting:ended', { meetingId: meeting._id, roomId: meeting.roomId });
          }
        }
      } catch (err) {
        console.error('[Socket end-meeting Error] Could not update meeting status to ended:', err.message);
      }
    });

    // ── Classroom Chat messages
    socket.on('send-message', ({ roomId, message }) => {
      if (!message?.trim()) return;
      io.to(roomId).emit('new-message', {
        senderId: socket.id,
        senderName: user.name,
        message: message.trim(),
        timestamp: Date.now(),
      });
    });

    // ── Broadcast media state changes (mic/camera)
    socket.on('media-state', ({ roomId, audio, video }) => {
      socket.to(roomId).emit('peer-media-state', { socketId: socket.id, userId: user.userId, audio, video });
    });

    // ── Raised hand (classroom)
    socket.on('raise-hand', ({ roomId }) => {
      const room = rooms.get(roomId);
      if (room) {
        if (!room.raisedHands) room.raisedHands = [];
        const item = { socketId: socket.id, name: user.name, userId: user.userId };
        if (!room.raisedHands.some((h) => h.socketId === socket.id || (h.userId && h.userId === user.userId))) {
          room.raisedHands.push(item);
        }
        io.to(roomId).emit('hand-raised', item);
      }
    });

    // ── Lowered hand (classroom)
    socket.on('lower-hand', ({ roomId, targetSocketId }) => {
      const room = rooms.get(roomId);
      if (room) {
        if (room.raisedHands) {
          room.raisedHands = room.raisedHands.filter((h) =>
            h.socketId !== targetSocketId && h.name !== targetSocketId && h.userId !== targetSocketId
          );
        }
        io.to(roomId).emit('hand-lowered', {
          socketId: targetSocketId,
        });
      }
    });

    // ── Screen share state
    socket.on('screen-share-start', ({ roomId }) => {
      socket.to(roomId).emit('screen-share-started', { socketId: socket.id, userId: user.userId, name: user.name });
    });

    socket.on('screen-share-stop', ({ roomId }) => {
      socket.to(roomId).emit('screen-share-stopped', { socketId: socket.id, userId: user.userId });
    });

    // ── Staff grants or revokes student microphone/camera permission
    socket.on('speaker-permission', ({ roomId, targetUserId, canPublish }) => {
      if (user.role !== 'staff' || !roomId || !targetUserId) return;
      io.to(roomId).emit('speaker-permission-changed', {
        userId: String(targetUserId),
        canPublish: Boolean(canPublish),
      });
    });

    socket.on('disconnect', () => {
      console.log(`[Socket.io] Client disconnected: ${socket.id} (${user.name})`);
      const su = socketUsers.get(socket.id);
      if (su?.roomId) cleanupSocket(socket, su.roomId);
      socketUsers.delete(socket.id);
    });
  });

  return io;
};

const getIO = () => {
  if (!io) {
    throw new Error('[Socket.io] Cannot retrieve socket instance before initialization!');
  }
  return io;
};

module.exports = {
  initSocket,
  getIO
};
