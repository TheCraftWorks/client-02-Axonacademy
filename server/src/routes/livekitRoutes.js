const express = require('express');
const { AccessToken, RoomServiceClient } = require('livekit-server-sdk');
const LiveMeeting = require('../models/LiveMeeting');
const { protect } = require('../middleware/auth');
const {
  findMeetingByRoomOrId,
  checkMeetingAccess,
  ensureMeetingRoomLink,
} = require('../utils/meetingAccess');

const router = express.Router();

function getLiveKitHttpUrl() {
  const raw = process.env.LIVEKIT_URL || process.env.VITE_LIVEKIT_URL || 'wss://axon-6ojdv3b4.livekit.cloud';
  if (raw.startsWith('wss://')) return `https://${raw.slice(6)}`;
  if (raw.startsWith('ws://')) return `http://${raw.slice(5)}`;
  return raw;
}

// Generate a token for a user to join a specific LiveKit room (Broadcast Mode)
router.get('/get-token', protect, async (req, res) => {
  const { room } = req.query;

  if (!room || !String(room).trim()) {
    return res.status(400).json({ error: 'room is required' });
  }

  const requestedRoom = String(room).trim();
  const apiKey = process.env.LIVEKIT_API_KEY || 'devkey';
  const apiSecret = process.env.LIVEKIT_API_SECRET || 'secret';

  try {
    const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(requestedRoom))
      .populate('classroom', 'name code students instructors createdBy status');

    let isHost = ['admin', 'superadmin'].includes(req.user.role);
    let canonicalRoom = requestedRoom;

    if (meeting) {
      await ensureMeetingRoomLink(meeting);
      canonicalRoom = meeting.roomId || String(meeting._id);

      if (meeting.status === 'cancelled') {
        return res.status(410).json({ error: 'This live class has been cancelled.' });
      }
      if (meeting.status === 'ended') {
        return res.status(410).json({ error: 'This live class has already ended.' });
      }

      const access = await checkMeetingAccess(meeting, req.user, {
        classroomDoc: meeting.classroom && meeting.classroom._id ? meeting.classroom : undefined,
      });

      if (!access.allowed) {
        return res.status(403).json({
          error: 'You are not authorized to join this live class. Please ensure you are enrolled in the classroom.',
        });
      }

      isHost = access.isHost;
    } else if (req.user.role === 'student') {
      return res.status(404).json({ error: 'Live class session not found.' });
    }

    const displayName = req.user.fullName || req.user.email || 'Participant';
    const userId = String(req.user._id);

    // Broadcast mode:
    // - Use unique MongoDB user ID as LiveKit identity so 200+ students never kick each other on duplicate names
    // - Staff (admin/superadmin/faculty) publish camera, mic, and screen share
    // - Students join as view-only subscribers (canPublish: false) with data-channel rights
    const at = new AccessToken(apiKey, apiSecret, {
      identity: userId,
      name: displayName,
      ttl: '24h',
      metadata: JSON.stringify({
        userId,
        role: isHost ? 'staff' : 'student',
        appRole: req.user.role,
        name: displayName,
      }),
    });

    at.addGrant({
      roomJoin: true,
      room: canonicalRoom,
      canPublish: isHost,
      canSubscribe: true,
      canPublishData: true,
      roomAdmin: isHost,
    });

    const token = await at.toJwt();
    res.json({
      token,
      roomName: canonicalRoom,
      role: isHost ? 'staff' : 'student',
      canPublish: isHost,
    });
  } catch (err) {
    console.error('Error generating LiveKit token:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Allow host to temporarily grant or revoke publish permission for a student who raised their hand
router.post('/speaker-permission', protect, async (req, res) => {
  const { room, identity, canPublish } = req.body || {};
  if (!room || !identity) {
    return res.status(400).json({ error: 'room and identity are required' });
  }

  try {
    const meeting = await LiveMeeting.findOne(findMeetingByRoomOrId(String(room).trim()))
      .populate('classroom', 'students instructors createdBy');

    let isHost = ['admin', 'superadmin'].includes(req.user.role);
    let canonicalRoom = String(room).trim();
    if (meeting) {
      canonicalRoom = meeting.roomId || String(meeting._id);
      const access = await checkMeetingAccess(meeting, req.user, {
        classroomDoc: meeting.classroom && meeting.classroom._id ? meeting.classroom : undefined,
      });
      isHost = access.isHost;
    } else if (req.user.role === 'student') {
      isHost = false;
    }

    if (!isHost) {
      return res.status(403).json({ error: 'Only teachers or admins can manage speaker permissions.' });
    }

    const apiKey = process.env.LIVEKIT_API_KEY || 'devkey';
    const apiSecret = process.env.LIVEKIT_API_SECRET || 'secret';
    const roomService = new RoomServiceClient(getLiveKitHttpUrl(), apiKey, apiSecret);

    await roomService.updateParticipant(canonicalRoom, String(identity), undefined, {
      canPublish: Boolean(canPublish),
      canSubscribe: true,
      canPublishData: true,
    });

    res.json({ success: true, identity: String(identity), canPublish: Boolean(canPublish) });
  } catch (err) {
    console.error('Error updating speaker permission:', err);
    res.status(500).json({ error: err.message || 'Failed to update speaker permission' });
  }
});

module.exports = router;
