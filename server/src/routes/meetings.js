const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');

const User = require('../models/User');
const LiveMeeting = require('../models/LiveMeeting');
const Classroom = require('../models/Classroom');
const Notification = require('../models/Notification');
const Attendance = require('../models/Attendance');
const { protect, restrictTo, verifyClassroomAccess } = require('../middleware/auth');
const { sendFCMNotification } = require('../config/firebase');
const {
  findMeetingByRoomOrId,
  buildMeetingPath,
  buildFullJoinUrl,
  generateUniqueRoomId,
  ensureMeetingRoomLink,
  checkMeetingAccess,
} = require('../utils/meetingAccess');

const attachLinkFields = (meetingObj) => {
  if (!meetingObj) return meetingObj;
  const roomId = meetingObj.roomId;
  const meetingLink = meetingObj.meetingLink || buildMeetingPath(roomId);
  return {
    ...meetingObj,
    meetingLink,
    webexLink: meetingObj.webexLink || meetingLink,
    joinUrl: buildFullJoinUrl(roomId),
  };
};

// Socket notification helper
const notifyMeetingCreated = async (meeting) => {
  try {
    const { getIO } = require('../config/socket');
    const io = getIO();
    io.to(`classroom:${meeting.classroom}`).emit('meeting:created', {
      _id: meeting._id,
      title: meeting.title,
      scheduledAt: meeting.scheduledAt,
      roomId: meeting.roomId,
      meetingLink: meeting.meetingLink || buildMeetingPath(meeting.roomId),
    });
  } catch (err) {
    console.error(err);
  }
};

const resolveClassroom = async (classroomIdentifier) => {
  if (!classroomIdentifier) return null;
  const isObjectId = /^[0-9a-fA-F]{24}$/.test(classroomIdentifier);
  let classroom = null;
  if (isObjectId) {
    classroom = await Classroom.findById(classroomIdentifier);
  }
  if (!classroom) {
    classroom = await Classroom.findOne({
      $or: [
        { code: classroomIdentifier },
        { name: classroomIdentifier }
      ]
    });
  }
  return classroom;
};

const verifyMeetingAccess = async (meeting, user, classroomDoc = null) => {
  return checkMeetingAccess(meeting, user, { classroomDoc });
};

const upsertSingleAttendance = async (meeting, userId, joinedAt, leftAt = null, markedBy = 'auto') => {
  if (!userId || !joinedAt) return null;
  const endRef = leftAt ? new Date(leftAt) : new Date();
  const duration = Math.max(0, Math.round((endRef.getTime() - new Date(joinedAt).getTime()) / 60000));
  const scheduledDate = meeting.scheduledAt || joinedAt || new Date();

  return Attendance.findOneAndUpdate(
    { meeting: meeting._id, student: userId },
    {
      $set: {
        classroom: meeting.classroom?._id || meeting.classroom,
        date: scheduledDate,
        status: duration >= 1 ? 'present' : 'late',
        markedBy,
        joinedAt,
        leftAt: leftAt || null,
        duration,
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
};

// Atomic attendee registration (VersionError-safe under 200+ concurrent joins)
const recordJoinAttendance = async (meeting, userId) => {
  const now = new Date();
  let updated = await LiveMeeting.findOneAndUpdate(
    {
      _id: meeting._id,
      attendees: {
        $not: {
          $elemMatch: {
            student: userId,
            leftAt: null,
          }
        }
      }
    },
    {
      $push: {
        attendees: {
          student: userId,
          joinedAt: now,
          leftAt: null,
          duration: 0,
        }
      }
    },
    { new: true }
  ).select('classroom scheduledAt attendees');

  const source = updated || meeting;
  const openEntry = (source.attendees || []).find(
    (a) => a.student && String(a.student._id || a.student) === String(userId) && !a.leftAt
  );
  const joinedAt = openEntry?.joinedAt || now;
  const attendance = await upsertSingleAttendance(meeting, userId, joinedAt, null);
  return { joinedAt, attendance };
};

// Bulk finalize attendance on meeting end (fast for 200+ attendees)
const finalizeAllMeetingAttendance = async (meeting, endedAt = new Date()) => {
  const rawAttendees = Array.isArray(meeting.attendees) ? meeting.attendees : [];
  const updatedAttendees = rawAttendees.map((att) => {
    const plain = typeof att.toObject === 'function' ? att.toObject() : { ...att };
    const leftAt = plain.leftAt || endedAt;
    const joinedAt = plain.joinedAt || endedAt;
    const duration = plain.leftAt && typeof plain.duration === 'number'
      ? plain.duration
      : Math.max(0, Math.round((new Date(leftAt).getTime() - new Date(joinedAt).getTime()) / 60000));
    return {
      ...plain,
      joinedAt,
      leftAt,
      duration,
    };
  });

  await LiveMeeting.updateOne(
    { _id: meeting._id },
    {
      $set: {
        status: 'ended',
        endedAt,
        attendees: updatedAttendees,
      }
    }
  );

  const ops = updatedAttendees
    .filter((a) => a.student)
    .map((a) => {
      const studentId = a.student._id || a.student;
      const scheduledDate = meeting.scheduledAt || a.joinedAt || endedAt;
      return {
        updateOne: {
          filter: { meeting: meeting._id, student: studentId },
          update: {
            $set: {
              classroom: meeting.classroom?._id || meeting.classroom,
              date: scheduledDate,
              status: a.duration >= 1 ? 'present' : 'late',
              markedBy: 'auto',
              joinedAt: a.joinedAt,
              leftAt: a.leftAt,
              duration: a.duration,
            }
          },
          upsert: true,
        }
      };
    });

  if (ops.length > 0) {
    await Attendance.bulkWrite(ops, { ordered: false });
  }
  return updatedAttendees;
};

// GET /classroom/:classroomId → Get all meetings for a classroom (accessible to enrolled students/admins)
router.get('/classroom/:classroomId', protect, async (req, res, next) => {
  try {
    const classroom = await resolveClassroom(req.params.classroomId);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    // Verify classroom access
    if (!verifyClassroomAccess(classroom, req.user, false)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const meetings = await LiveMeeting.find({ classroom: classroom._id })
      .select('-waitingRoom -attendees')
      .populate('createdBy', 'fullName')
      .sort({ scheduledAt: 1 })
      .lean();

    res.json({ success: true, meetings: meetings.map(attachLinkFields) });
  } catch (error) {
    next(error);
  }
});

// GET /my → Student/Admin: get all meetings for enrolled classrooms
router.get('/my', protect, async (req, res, next) => {
  try {
    const filter = { status: { $ne: 'cancelled' } };

    if (req.user.role === 'student') {
      const classrooms = await Classroom.find({
        'students.student': req.user._id,
        status: 'active'
      }).select('_id');
      filter.classroom = { $in: classrooms.map((c) => c._id) };
    } else if (req.user.role === 'faculty') {
      const classrooms = await Classroom.find({
        instructors: req.user._id,
        status: 'active'
      }).select('_id');
      filter.classroom = { $in: classrooms.map((c) => c._id) };
    }

    const meetings = await LiveMeeting.find(filter)
      .select('-waitingRoom -attendees')
      .populate('classroom', 'name code')
      .populate('createdBy', 'fullName')
      .sort({ scheduledAt: 1 })
      .lean();

    res.json({ success: true, meetings: meetings.map(attachLinkFields) });
  } catch (error) {
    next(error);
  }
});

// GET /room/:roomId → Get meeting detail by roomId (used for lobby/room route)
router.get('/room/:roomId', protect, async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(req.params.roomId))
      .populate('classroom', 'name code students instructors createdBy')
      .populate('createdBy', 'fullName email')
      .populate('attendees.student', 'fullName email avatar');

    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    await ensureMeetingRoomLink(meeting);

    const access = await verifyMeetingAccess(meeting, req.user, meeting.classroom);
    if (!access.allowed) {
      console.warn(`[Meeting Access Denied] User: ${req.user._id} (${req.user.role}) for Room: ${req.params.roomId}`);
      return res.status(403).json({ success: false, message: 'You are not authorized to view this meeting room. Please ensure you are enrolled in the classroom.' });
    }

    const meetingObj = attachLinkFields(meeting.toObject());
    meetingObj.attendeeCount = Array.isArray(meetingObj.attendees) ? meetingObj.attendees.length : 0;
    if (!access.isHost) {
      delete meetingObj.attendees;
    }

    res.json({ success: true, meeting: meetingObj, isHost: access.isHost });
  } catch (error) {
    next(error);
  }
});

// POST /room/:roomId/join → Student/Admin joins by roomId
router.post('/room/:roomId/join', protect, async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(req.params.roomId))
      .populate('classroom', 'name code students instructors createdBy');
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    if (meeting.status === 'cancelled' || meeting.status === 'ended') {
      return res.status(410).json({
        success: false,
        message: meeting.status === 'cancelled' ? 'This live class has been cancelled.' : 'This live class has already ended.'
      });
    }

    await ensureMeetingRoomLink(meeting);

    const access = await verifyMeetingAccess(meeting, req.user, meeting.classroom);
    if (!access.allowed) {
      return res.status(403).json({ success: false, message: 'You are not authorized to join this meeting room. Please ensure you are enrolled in the classroom.' });
    }

    await recordJoinAttendance(meeting, req.user._id);

    res.json({
      success: true,
      message: 'Successfully joined meeting lobby',
      isHost: access.isHost,
      meeting: {
        _id: meeting._id,
        title: meeting.title,
        roomId: meeting.roomId,
        meetingLink: meeting.meetingLink || buildMeetingPath(meeting.roomId),
        joinUrl: buildFullJoinUrl(meeting.roomId),
        webexLink: meeting.webexLink,
        webexPassword: meeting.webexPassword,
        status: meeting.status
      }
    });
  } catch (error) {
    next(error);
  }
});

// POST /room/:roomId/heartbeat → keep live-class attendance duration fresh (VersionError-safe)
router.post('/room/:roomId/heartbeat', protect, async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(req.params.roomId))
      .select('classroom roomId scheduledAt attendees status createdBy');
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    const access = await verifyMeetingAccess(meeting, req.user);
    if (!access.allowed) {
      return res.status(403).json({ success: false, message: 'You are not authorized to update this meeting attendance' });
    }

    let attendee = meeting.attendees.find((a) => a.student && a.student.toString() === req.user._id.toString() && !a.leftAt);
    if (!attendee) {
      const joined = await recordJoinAttendance(meeting, req.user._id);
      return res.json({ success: true, duration: 0, attendance: joined.attendance });
    }

    const newDuration = Math.max(0, Math.round((Date.now() - new Date(attendee.joinedAt).getTime()) / 60000));
    const durationChanged = attendee.duration !== newDuration;

    if (durationChanged) {
      await LiveMeeting.updateOne(
        { _id: meeting._id },
        { $set: { 'attendees.$[elem].duration': newDuration } },
        { arrayFilters: [{ 'elem.student': req.user._id, 'elem.leftAt': null }] }
      );
      const attendance = await upsertSingleAttendance(meeting, req.user._id, attendee.joinedAt, null);
      return res.json({ success: true, duration: newDuration, attendance });
    }

    res.json({ success: true, duration: attendee.duration || 0 });
  } catch (error) {
    next(error);
  }
});

// POST /room/:roomId/leave → finalize live-class attendance duration by roomId
router.post('/room/:roomId/leave', protect, async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(req.params.roomId))
      .select('classroom roomId scheduledAt attendees createdBy');
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    const access = await verifyMeetingAccess(meeting, req.user);
    if (!access.allowed) {
      return res.status(403).json({ success: false, message: 'You are not authorized to update this meeting attendance' });
    }

    const attendee = meeting.attendees.find((a) => a.student && a.student.toString() === req.user._id.toString() && !a.leftAt);
    if (attendee) {
      const leftAt = new Date();
      const duration = Math.max(0, Math.round((leftAt.getTime() - new Date(attendee.joinedAt).getTime()) / 60000));
      await LiveMeeting.updateOne(
        { _id: meeting._id },
        { $set: { 'attendees.$[elem].leftAt': leftAt, 'attendees.$[elem].duration': duration } },
        { arrayFilters: [{ 'elem.student': req.user._id, 'elem.leftAt': null }] }
      );
      await upsertSingleAttendance(meeting, req.user._id, attendee.joinedAt, leftAt);
    }

    res.json({ success: true, message: 'Successfully left meeting room' });
  } catch (error) {
    next(error);
  }
});

// GET /today → Admin: get today's scheduled/live meetings (for "Today's Classes" panel)
// IMPORTANT: must be defined BEFORE /:id to prevent 'today' being treated as an ObjectId
router.get('/today', protect, restrictTo('admin', 'superadmin'), async (req, res, next) => {
  try {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const meetings = await LiveMeeting.find({
      scheduledAt: { $gte: startOfDay, $lte: endOfDay },
      status: { $ne: 'cancelled' }
    })
      .select('-waitingRoom -attendees')
      .populate('classroom', 'name code')
      .sort({ scheduledAt: 1 })
      .lean();

    res.json({ success: true, meetings: meetings.map(attachLinkFields) });
  } catch (error) {
    next(error);
  }
});

// GET /:id → Get meeting detail
router.get('/:id', protect, async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findById(req.params.id)
      .populate('classroom')
      .populate('createdBy', 'fullName')
      .populate('attendees.student', 'fullName email avatar');

    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    await ensureMeetingRoomLink(meeting);

    const access = await verifyMeetingAccess(meeting, req.user, meeting.classroom);
    if (!access.allowed) {
      return res.status(403).json({ success: false, message: 'You are not authorized to view this meeting' });
    }

    const meetingObj = attachLinkFields(meeting.toObject());
    meetingObj.attendeeCount = Array.isArray(meetingObj.attendees) ? meetingObj.attendees.length : 0;
    if (!access.isHost) {
      delete meetingObj.attendees;
    }

    res.json({ success: true, meeting: meetingObj, isHost: access.isHost });
  } catch (error) {
    next(error);
  }
});

// POST /:id/join → Student/Admin: join meeting room (auth check: enrolled in classroom)
router.post('/:id/join', protect, async (req, res, next) => {
  try {
    const { id } = req.params;
    const meeting = await LiveMeeting.findById(id).populate('classroom', 'name code students instructors createdBy');
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    if (meeting.status === 'cancelled' || meeting.status === 'ended') {
      return res.status(410).json({
        success: false,
        message: meeting.status === 'cancelled' ? 'This live class has been cancelled.' : 'This live class has already ended.'
      });
    }

    await ensureMeetingRoomLink(meeting);

    const access = await verifyMeetingAccess(meeting, req.user, meeting.classroom);
    if (!access.allowed) {
      return res.status(403).json({ success: false, message: 'You are not authorized to join this meeting room' });
    }

    await recordJoinAttendance(meeting, req.user._id);

    res.json({
      success: true,
      message: 'Successfully joined meeting lobby',
      isHost: access.isHost,
      meeting: {
        _id: meeting._id,
        title: meeting.title,
        roomId: meeting.roomId,
        meetingLink: meeting.meetingLink || buildMeetingPath(meeting.roomId),
        joinUrl: buildFullJoinUrl(meeting.roomId),
        webexLink: meeting.webexLink,
        webexPassword: meeting.webexPassword,
        status: meeting.status
      }
    });
  } catch (error) {
    next(error);
  }
});

// POST /:id/leave → Student leaves meeting room, log duration
router.post('/:id/leave', protect, async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findById(req.params.id).select('classroom scheduledAt attendees');
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    const attendee = meeting.attendees.find((a) => a.student && a.student.toString() === req.user._id.toString() && !a.leftAt);
    if (attendee) {
      const leftAt = new Date();
      const duration = Math.max(0, Math.round((leftAt.getTime() - new Date(attendee.joinedAt).getTime()) / 60000));
      await LiveMeeting.updateOne(
        { _id: meeting._id },
        { $set: { 'attendees.$[elem].leftAt': leftAt, 'attendees.$[elem].duration': duration } },
        { arrayFilters: [{ 'elem.student': req.user._id, 'elem.leftAt': null }] }
      );
      await upsertSingleAttendance(meeting, req.user._id, attendee.joinedAt, leftAt);
    }

    res.json({ success: true, message: 'Successfully left meeting room' });
  } catch (error) {
    next(error);
  }
});

// Admin and Faculty endpoints (applied to routes below)
router.use(protect);
router.use(restrictTo('admin', 'superadmin', 'faculty'));

// POST / → Admin: create live meeting for classroom
router.post('/', async (req, res, next) => {
  try {
    const {
      classroom,
      title,
      description,
      scheduledAt,
      duration,
      sendWhatsApp = false,
      sendPortalNotification = true,
    } = req.body;

    if (!classroom || !title || !scheduledAt) {
      return res.status(400).json({ success: false, message: 'Classroom, title, and scheduled time are required' });
    }

    const classroomDoc = await resolveClassroom(classroom);
    if (!classroomDoc) {
      console.error('[Meeting Create Error] Classroom not found:', classroom);
      return res.status(404).json({ success: false, message: 'Classroom not found for meeting creation' });
    }

    if (!verifyClassroomAccess(classroomDoc, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    console.log(`[Meeting Create] Creating Virtual Classroom for classroom: ${classroomDoc.name} (${classroomDoc._id})`);

    const roomCode = await generateUniqueRoomId();
    const meetingPath = buildMeetingPath(roomCode);
    const fullJoinUrl = buildFullJoinUrl(roomCode);

    const meeting = await LiveMeeting.create({
      classroom: classroomDoc._id,
      title,
      description,
      scheduledAt: new Date(scheduledAt),
      duration: duration || 60,
      createdBy: req.user._id,
      roomId: roomCode,
      meetingLink: meetingPath,
      webexMeetingId: roomCode,
      webexLink: meetingPath,
      webexPassword: '',
      notified: {
        whatsapp: !!sendWhatsApp,
        portal: !!sendPortalNotification,
        sentAt: (sendWhatsApp || sendPortalNotification) ? new Date() : null
      }
    });

    // Increment totalLiveSessions classroom stats
    await Classroom.findByIdAndUpdate(classroomDoc._id, {
      $inc: { 'stats.totalLiveSessions': 1 }
    });

    if (sendPortalNotification) {
      await notifyMeetingCreated(meeting);

      const studentIds = classroomDoc.students
        .filter((s) => s.status === 'active')
        .map((s) => s.student)
        .filter(Boolean);
      const notifications = studentIds.map((studentId) => ({
        recipient: studentId,
        type: 'live_session',
        title: `Live class scheduled: ${title}`,
        message: `${title} is scheduled for ${new Date(scheduledAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}.`,
        priority: 'medium',
        actionUrl: meetingPath,
        metadata: {
          classroom: classroomDoc._id,
          meetingId: meeting._id,
          roomId: roomCode,
          meetingLink: meetingPath,
        }
      }));
      if (notifications.length > 0) {
        const createdNotifications = await Notification.insertMany(notifications);
        try {
          const { getIO } = require('../config/socket');
          const io = getIO();
          createdNotifications.forEach((notif) => {
            io.to(`user:${notif.recipient}`).emit('notification:new', notif);
          });
        } catch (socketErr) {
          console.log('[Socket Error] Could not emit portal notifications:', socketErr.message);
        }
      }

      // ── Email: send meeting details via email in batches to avoid provider throttling ─
      try {
        const enrolledStudents = await User.find(
          { _id: { $in: studentIds } },
          'fullName email'
        ).lean();
        if (enrolledStudents.length > 0) {
          const { sendMeetingScheduledEmail } = require('../services/emailService');
          (async () => {
            const batchSize = 5;
            for (let i = 0; i < enrolledStudents.length; i += batchSize) {
              const chunk = enrolledStudents.slice(i, i + batchSize);
              await Promise.all(
                chunk.map((student) =>
                  sendMeetingScheduledEmail(student, meeting, classroomDoc.name).catch((err) =>
                    console.error(`[Email Error] Failed to send email to ${student.email}:`, err.message)
                  )
                )
              );
            }
          })().catch((err) => console.error('[Email Error] Error sending batch emails:', err));
        }
      } catch (emailErr) {
        console.error('[Email Error] Failed to query student details or send emails:', emailErr.message);
      }

      // ── FCM Push: send instant push notification to enrolled students ─────
      try {
        const studentsWithTokens = await User.find(
          { _id: { $in: studentIds }, fcmTokens: { $exists: true, $not: { $size: 0 } } },
          { fcmTokens: 1 }
        ).lean();

        const allTokens = [...new Set(studentsWithTokens.flatMap((u) => u.fcmTokens))];

        if (allTokens.length > 0) {
          const scheduledTime = new Date(scheduledAt).toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit', month: 'short',
            hour: '2-digit', minute: '2-digit', hour12: true,
          });

          sendFCMNotification(allTokens, {
            title: `📅 Live Class Scheduled: ${title}`,
            body: `${classroomDoc.name} · Scheduled for ${scheduledTime}.`,
            data: {
              type: 'meeting_scheduled',
              meetingId: String(meeting._id),
              roomId: roomCode,
              click_action: fullJoinUrl,
            },
          }).then(async ({ invalidTokens }) => {
            if (invalidTokens && invalidTokens.length > 0) {
              await User.updateMany(
                { fcmTokens: { $in: invalidTokens } },
                { $pull: { fcmTokens: { $in: invalidTokens } } }
              );
              console.log(`[FCM] Purged ${invalidTokens.length} invalid token(s) after schedule push.`);
            }
          }).catch((fcmErr) => {
            console.error('[FCM] Push notification failed for meeting creation:', fcmErr.message);
          });
        }
      } catch (fcmErr) {
        console.error('[FCM] Push notification failed for meeting creation:', fcmErr.message);
      }
    }

    if (sendWhatsApp) {
      console.log(`[WhatsApp Service Mock] Notify classroom students about: "${title}" (${fullJoinUrl})`);
    }

    try {
      const classroomsRouter = require('./classrooms');
      if (typeof classroomsRouter.clearClassroomCache === 'function') {
        classroomsRouter.clearClassroomCache();
      }
    } catch (e) {}

    res.status(201).json({
      success: true,
      message: 'Meeting scheduled successfully',
      meeting: attachLinkFields(meeting.toObject()),
      joinUrl: fullJoinUrl,
    });
  } catch (error) {
    next(error);
  }
});

// PUT /:id → Admin: edit meeting
router.put('/:id', async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findById(req.params.id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    const classroom = await Classroom.findById(meeting.classroom);
    if (!classroom || !verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const editableFields = ['title', 'description', 'scheduledAt', 'duration', 'status', 'joinPassword'];
    editableFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        meeting[field] = req.body[field];
      }
    });
    await ensureMeetingRoomLink(meeting);
    await meeting.save();

    try {
      const classroomsRouter = require('./classrooms');
      if (typeof classroomsRouter.clearClassroomCache === 'function') {
        classroomsRouter.clearClassroomCache();
      }
    } catch (e) {}

    res.json({ success: true, message: 'Meeting updated successfully', meeting: attachLinkFields(meeting.toObject()) });
  } catch (error) {
    next(error);
  }
});

// DELETE /:id → Admin: cancel meeting
router.delete('/:id', async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findById(req.params.id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    const classroom = await Classroom.findById(meeting.classroom);
    if (!classroom || !verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    meeting.status = 'cancelled';
    await meeting.save();

    // Decrement totalLiveSessions classroom stats
    await Classroom.findByIdAndUpdate(meeting.classroom, {
      $inc: { 'stats.totalLiveSessions': -1 }
    });

    try {
      const classroomsRouter = require('./classrooms');
      if (typeof classroomsRouter.clearClassroomCache === 'function') {
        classroomsRouter.clearClassroomCache();
      }
    } catch (e) {}

    res.json({ success: true, message: 'Meeting cancelled successfully' });
  } catch (error) {
    next(error);
  }
});

// POST /:id/start → Admin: start meeting
router.post('/:id/start', async (req, res, next) => {
  try {
    const { id } = req.params;
    const meeting = await LiveMeeting.findById(id).populate('classroom');
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    const classroomDoc = meeting.classroom?._id
      ? meeting.classroom
      : await Classroom.findById(meeting.classroom);

    if (!classroomDoc || !verifyClassroomAccess(classroomDoc, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    await ensureMeetingRoomLink(meeting);

    meeting.status = 'live';
    meeting.startedAt = new Date();
    await meeting.save();

    try {
      const classroomsRouter = require('./classrooms');
      if (typeof classroomsRouter.clearClassroomCache === 'function') {
        classroomsRouter.clearClassroomCache();
      }
    } catch (e) {}

    // ── Socket: notify enrolled students in real-time ─────────────────────
    try {
      const { getIO } = require('../config/socket');
      const io = getIO();
      io.to(`classroom:${classroomDoc._id}`).emit('meeting:live', {
        meetingId: meeting._id,
        title: meeting.title,
        roomId: meeting.roomId,
        meetingLink: meeting.meetingLink || buildMeetingPath(meeting.roomId),
      });
      io.emit('admin:class-started', { meetingId: meeting._id, roomId: meeting.roomId });
    } catch (socketErr) {
      console.log('[Socket Error] Could not emit class started alert:', socketErr.message);
    }

    // ── FCM Push: send instant mobile push to enrolled students ───────────
    try {
      if (classroomDoc) {
        const activeStudentIds = (classroomDoc.students || [])
          .filter((s) => s.status === 'active')
          .map((s) => s.student?._id || s.student)
          .filter(Boolean);

        if (activeStudentIds.length > 0) {
          const studentsWithTokens = await User.find(
            { _id: { $in: activeStudentIds }, fcmTokens: { $exists: true, $not: { $size: 0 } } },
            { fcmTokens: 1 }
          ).lean();

          const allTokens = [...new Set(studentsWithTokens.flatMap((u) => u.fcmTokens))];

          if (allTokens.length > 0) {
            const fullJoinUrl = buildFullJoinUrl(meeting.roomId);
            const classroomName = classroomDoc.name || 'your class';

            sendFCMNotification(allTokens, {
              title: `🔴 Live Class is NOW LIVE: ${meeting.title}`,
              body: `${classroomName} is starting now! Tap to join class.`,
              data: {
                type: 'live_class_started',
                meetingId: String(meeting._id),
                roomId: meeting.roomId,
                click_action: fullJoinUrl,
              },
            }).then(async ({ invalidTokens }) => {
              if (invalidTokens && invalidTokens.length > 0) {
                await User.updateMany(
                  { fcmTokens: { $in: invalidTokens } },
                  { $pull: { fcmTokens: { $in: invalidTokens } } }
                );
                console.log(`[FCM] Purged ${invalidTokens.length} invalid token(s).`);
              }
            }).catch((fcmErr) => {
              console.error('[FCM] Push notification failed for class start:', fcmErr.message);
            });
          }
        }
      }
    } catch (fcmErr) {
      console.error('[FCM] Push notification failed for class start:', fcmErr.message);
    }

    res.json({ success: true, message: 'Live class started successfully', meeting: attachLinkFields(meeting.toObject()) });
  } catch (error) {
    next(error);
  }
});

// POST /:id/end → Admin: end meeting
router.post('/:id/end', async (req, res, next) => {
  try {
    const { id } = req.params;
    const meeting = await LiveMeeting.findById(id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    const classroom = await Classroom.findById(meeting.classroom);
    if (!classroom || !verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const endedAt = new Date();
    await finalizeAllMeetingAttendance(meeting, endedAt);

    try {
      const classroomsRouter = require('./classrooms');
      if (typeof classroomsRouter.clearClassroomCache === 'function') {
        classroomsRouter.clearClassroomCache();
      }
    } catch (e) {}

    // Emit ended socket alert
    try {
      const { getIO } = require('../config/socket');
      const io = getIO();
      io.to(`classroom:${meeting.classroom}`).emit('meeting:ended', { meetingId: meeting._id, roomId: meeting.roomId });
      if (meeting.roomId) {
        io.to(meeting.roomId).emit('meeting-ended');
      }
    } catch (socketErr) {
      console.log('[Socket Error] Could not emit class ended alert:', socketErr.message);
    }

    res.json({
      success: true,
      message: 'Live class ended successfully',
      meeting: { ...attachLinkFields(meeting.toObject()), status: 'ended', endedAt },
    });
  } catch (error) {
    next(error);
  }
});

// GET /:id/attendance → Admin: get attendance list for this meeting
router.get('/:id/attendance', async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findById(req.params.id)
      .populate('attendees.student', 'fullName email phone avatar');

    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    const classroom = await Classroom.findById(meeting.classroom);
    if (!classroom || !verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    res.json({ success: true, attendees: meeting.attendees });
  } catch (error) {
    next(error);
  }
});

// POST /:id/notify → Admin: re-send notifications
router.post('/:id/notify', async (req, res, next) => {
  try {
    const meeting = await LiveMeeting.findById(req.params.id);
    if (!meeting) {
      return res.status(404).json({ success: false, message: 'Meeting not found' });
    }

    const classroom = await Classroom.findById(meeting.classroom);
    if (!classroom || !verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    console.log(`[Notification Service Mock] Resending WhatsApp/Portal notification for meeting: "${meeting.title}"`);
    res.json({ success: true, message: 'Notifications resent successfully' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
