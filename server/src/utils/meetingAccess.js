const crypto = require('crypto');
const mongoose = require('mongoose');
const Classroom = require('../models/Classroom');
const LiveMeeting = require('../models/LiveMeeting');
const { verifyClassroomAccess } = require('../middleware/auth');

function findMeetingByRoomOrId(roomOrId) {
  const isObjId = mongoose.Types.ObjectId.isValid(roomOrId);
  return isObjId ? { $or: [{ roomId: roomOrId }, { _id: roomOrId }] } : { roomId: roomOrId };
}

function getPrimaryClientUrl() {
  const rawUrl = process.env.CLIENT_URL || 'http://localhost:8080';
  const urls = rawUrl.split(',').map((u) => u.trim()).filter(Boolean);
  return urls.find((u) => u.startsWith('https://')) || urls[0] || 'http://localhost:8080';
}

function buildMeetingPath(roomId) {
  return roomId ? `/live/${roomId}` : '';
}

function buildFullJoinUrl(roomId) {
  if (!roomId) return '';
  return `${getPrimaryClientUrl().replace(/\/+$/, '')}/live/${roomId}`;
}

async function generateUniqueRoomId() {
  for (let i = 0; i < 10; i++) {
    const code = `${crypto.randomInt(100, 1000)}-${crypto.randomInt(100, 1000)}-${crypto.randomInt(100, 1000)}`;
    const exists = await LiveMeeting.exists({ roomId: code });
    if (!exists) return code;
  }
  return `${crypto.randomInt(100, 1000)}-${crypto.randomBytes(2).toString('hex')}-${crypto.randomInt(100, 1000)}`;
}

async function ensureMeetingRoomLink(meeting) {
  if (!meeting) return meeting;
  let dirty = false;

  if (!meeting.roomId) {
    meeting.roomId = await generateUniqueRoomId();
    dirty = true;
  }

  const canonicalPath = buildMeetingPath(meeting.roomId);
  if (meeting.meetingLink !== canonicalPath) {
    meeting.meetingLink = canonicalPath;
    dirty = true;
  }
  if (meeting.webexMeetingId !== meeting.roomId) {
    meeting.webexMeetingId = meeting.roomId;
    dirty = true;
  }
  if (meeting.webexLink !== canonicalPath) {
    meeting.webexLink = canonicalPath;
    dirty = true;
  }

  if (dirty && typeof meeting.save === 'function') {
    await LiveMeeting.updateOne(
      { _id: meeting._id },
      {
        $set: {
          roomId: meeting.roomId,
          meetingLink: canonicalPath,
          webexMeetingId: meeting.roomId,
          webexLink: canonicalPath,
        },
      }
    );
  }

  return meeting;
}

async function checkMeetingAccess(meeting, user, { classroomDoc } = {}) {
  if (!meeting || !user || !user._id) {
    return {
      classroom: null,
      isAdmin: false,
      isFaculty: false,
      isHost: false,
      isEnrolled: false,
      allowed: false,
    };
  }

  const userId = String(user._id);
  const classroomId = meeting.classroom && meeting.classroom._id ? meeting.classroom._id : meeting.classroom;
  const classroom = classroomDoc || (classroomId ? await Classroom.findById(classroomId).select('name code students instructors createdBy status').lean() : null);

  const isAdmin = ['admin', 'superadmin'].includes(user.role);
  const isMeetingCreator = meeting.createdBy && String(meeting.createdBy._id || meeting.createdBy) === userId;
  const isFaculty = user.role === 'faculty' && (isMeetingCreator || (classroom ? verifyClassroomAccess(classroom, user, true) : false));
  const isHost = isAdmin || isFaculty;

  const isEnrolled = Boolean(
    classroom &&
    Array.isArray(classroom.students) &&
    classroom.students.some((s) => {
      if (!s || !s.student) return false;
      const sid = s.student._id ? String(s.student._id) : String(s.student);
      const active = !s.status || s.status === 'active' || s.status === 'enrolled';
      return sid === userId && active;
    })
  );

  return {
    classroom,
    isAdmin,
    isFaculty,
    isHost,
    isEnrolled,
    allowed: isHost || isEnrolled,
  };
}

module.exports = {
  findMeetingByRoomOrId,
  getPrimaryClientUrl,
  buildMeetingPath,
  buildFullJoinUrl,
  generateUniqueRoomId,
  ensureMeetingRoomLink,
  checkMeetingAccess,
};
