const express = require('express');
const router = express.Router();

const User = require('../models/User');
const Classroom = require('../models/Classroom');
const ClassroomAnnouncement = require('../models/ClassroomAnnouncement');
const StudentRequest = require('../models/StudentRequest');
const Program = require('../models/Program');
const LiveMeeting = require('../models/LiveMeeting');
const ClassroomRecording = require('../models/ClassroomRecording');
const Quiz = require('../models/Quiz');
const QuizAttempt = require('../models/QuizAttempt');
const ClassroomJoinRequest = require('../models/ClassroomJoinRequest');
const ClassroomFolder = require('../models/ClassroomFolder');
const ClassroomDocFolder = require('../models/ClassroomDocFolder');
const { sendWelcomeEmail } = require('../services/emailService');
const { protect, restrictTo, verifyClassroomAccess } = require('../middleware/auth');
const mongoose = require('mongoose');
const multer = require('multer');
const https = require('https');
const http = require('http');
const path = require('path');
const urlModule = require('url');
const { cloudinary } = require('../config/cloudinary');

// Multer for R2 uploads: keep file in memory so we can pass it to S3 SDK
const r2Upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB limit for PDFs
});

const slugify = (value) => String(value || '')
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');


// Redis client (graceful fallback to no-op if REDIS_URL not set)
const redis = require('../config/redis');
const REDIS_TTL_SEC = 120; // 2-minute Redis TTL

// In-memory cache for ultra-fast classroom responses (TTL: 60 seconds)
// Used as L1 cache; Redis is L2 (survives server restarts)
const responseCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 300;

function getCachedData(key) {
  const item = responseCache.get(key);
  if (!item) return null;
  if (Date.now() - item.timestamp > CACHE_TTL_MS) {
    responseCache.delete(key);
    return null;
  }
  return item.data;
}

function setCachedData(key, data) {
  // Evict oldest entries if cache exceeds maximum allowed size
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { data, timestamp: Date.now() });
  // Also persist to Redis asynchronously with prefix
  const redisKey = `cls:${key}`;
  redis.setex(redisKey, REDIS_TTL_SEC, JSON.stringify(data)).catch(() => {});
}

// Sweep expired in-memory cache items periodically to prevent memory accumulation
const cacheCleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [key, item] of responseCache.entries()) {
    if (now - item.timestamp > CACHE_TTL_MS) {
      responseCache.delete(key);
    }
  }
}, CACHE_TTL_MS);
if (cacheCleanupInterval.unref) cacheCleanupInterval.unref();

async function getCachedDataWithRedis(key) {
  // L1: in-memory
  const mem = getCachedData(key);
  if (mem) return mem;
  // L2: Redis
  try {
    const redisKey = `cls:${key}`;
    const raw = await redis.get(redisKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      // Populate L1 so subsequent calls are instant
      responseCache.set(key, { data: parsed, timestamp: Date.now() });
      return parsed;
    }
  } catch (_) {}
  return null;
}

function clearClassroomCache() {
  responseCache.clear();
  // Clear all related Redis keys
  const patterns = ['cls:*', 'classrooms:*', 'my_*', 'all_*', 'detail_*'];
  patterns.forEach(p => {
    redis.keys(p).then(keys => {
      if (keys && keys.length > 0) {
        keys.forEach(k => redis.del(k).catch(() => {}));
      }
    }).catch(() => {});
  });
}

// Clear on startup to prevent any stale cache from surviving code changes
clearClassroomCache();

router.clearClassroomCache = clearClassroomCache;


// Prevent CastError for all routes expecting a classroom :id
router.param('id', (req, res, next, id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid classroom ID format' });
  }
  next();
});

const resolveProgramId = async (program) => {
  if (!program) return null;
  if (mongoose.Types.ObjectId.isValid(program)) return program;

  const title = String(program).trim();
  if (!title) return null;

  const slug = slugify(title);
  let existingProgram = await Program.findOne({
    $or: [
      { title: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
      { slug }
    ]
  });

  if (!existingProgram) {
    existingProgram = await Program.create({
      title,
      slug,
      category: 'other',
      isPublished: true
    });
  }

  return existingProgram._id;
};

const normalizeClassroomRefs = async (payload) => {
  const normalized = { ...payload };

  if ('program' in normalized) {
    normalized.program = await resolveProgramId(normalized.program);
  }

  if ('batch' in normalized && normalized.batch && !mongoose.Types.ObjectId.isValid(normalized.batch)) {
    normalized.batch = null;
  }

  return normalized;
};

const attachMeetingsToClassrooms = async (classrooms) => {
  const list = Array.isArray(classrooms) ? classrooms : [classrooms];
  const classroomIds = list.map((classroom) => classroom._id);
  const meetings = await LiveMeeting.find({ classroom: { $in: classroomIds } })
    .populate('createdBy', 'fullName')
    .sort({ scheduledAt: 1 })
    .lean();

  const meetingsByClassroom = meetings.reduce((acc, meeting) => {
    const key = meeting.classroom.toString();
    if (!acc[key]) acc[key] = [];
    acc[key].push(meeting);
    return acc;
  }, {});

  const withMeetings = list.map((classroom) => ({
    ...classroom,
    meetings: meetingsByClassroom[classroom._id.toString()] || []
  }));

  return Array.isArray(classrooms) ? withMeetings : withMeetings[0];
};

const manualPopulate = async (list, path, select = 'fullName email phone', filterDeleted = false) => {
  const isArray = Array.isArray(list);
  const items = isArray ? list : [list];
  if (items.length === 0) return list;

  const pathParts = path.split('.');
  const ids = new Set();
  items.forEach(item => {
    if (!item) return;
    if (pathParts.length === 1) {
      const rawVal = item[pathParts[0]];
      const val = rawVal?._id ? rawVal._id.toString() : (typeof rawVal === 'string' ? rawVal : rawVal?.toString());
      if (val && mongoose.Types.ObjectId.isValid(val)) ids.add(val);
    } else if (pathParts.length === 2) {
      const array = item[pathParts[0]];
      if (Array.isArray(array)) {
        array.forEach(sub => {
          if (!sub) return;
          const rawVal = sub[pathParts[1]];
          const val = rawVal?._id ? rawVal._id.toString() : (typeof rawVal === 'string' ? rawVal : rawVal?.toString());
          if (val && mongoose.Types.ObjectId.isValid(val)) ids.add(val);
        });
      }
    }
  });

  const allIds = Array.from(ids);
  if (allIds.length === 0) return list;

  const users = await User.find({ _id: { $in: allIds } }).select(select + ' role isActive').lean();
  const userMap = users.reduce((acc, u) => { acc[u._id.toString()] = u; return acc; }, {});

  items.forEach(item => {
    if (!item) return;
    if (pathParts.length === 1) {
      const rawVal = item[pathParts[0]];
      const val = rawVal?._id ? rawVal._id.toString() : (typeof rawVal === 'string' ? rawVal : rawVal?.toString());
      if (val && userMap[val]) {
        item[pathParts[0]] = userMap[val];
      } else if (rawVal && typeof rawVal === 'object' && rawVal.fullName) {
        item[pathParts[0]] = rawVal;
      }
    } else if (pathParts.length === 2) {
      const array = item[pathParts[0]];
      if (Array.isArray(array)) {
        const populated = array.map(sub => {
          if (!sub) return sub;
          const rawVal = sub[pathParts[1]];
          const val = rawVal?._id ? rawVal._id.toString() : (typeof rawVal === 'string' ? rawVal : rawVal?.toString());
          const user = (val && userMap[val]) ? userMap[val] : (rawVal && typeof rawVal === 'object' && rawVal.fullName ? rawVal : rawVal);
          return { ...sub, [pathParts[1]]: user };
        });

        if (filterDeleted) {
          item[pathParts[0]] = populated.filter(sub => sub[pathParts[1]] !== null && sub[pathParts[1]] !== undefined);
        } else {
          item[pathParts[0]] = populated;
        }
      }
    }
  });

  return isArray ? items : items[0];
};

const attachClassroomDetails = async (classrooms, options = {}) => {
  const studentId = options.studentId ? options.studentId.toString() : null;
  const isList = options.isList === true;
  const isStaff = options.isStaff !== undefined ? options.isStaff : (!studentId);
  const list = Array.isArray(classrooms) ? classrooms : [classrooms];
  if (list.length === 0) return classrooms;

  // Ensure students.student is populated across classrooms
  await manualPopulate(list, 'students.student', 'fullName email phone avatar role isVerified isActive', false);
  const classroomIds = list.map((classroom) => classroom._id);

  // 1. Live Meetings (exclude waitingRoom, keep attendees for attendance stats)
  let meetingsQuery = LiveMeeting.find({ classroom: { $in: classroomIds } });
  if (isList) {
    meetingsQuery = meetingsQuery.select('-waitingRoom');
  } else {
    meetingsQuery = meetingsQuery.select('-waitingRoom').populate('createdBy', 'fullName');
  }
  meetingsQuery = meetingsQuery.sort({ scheduledAt: 1 }).lean();

  // 2. Folders (Video recordings)
  const foldersQuery = ClassroomFolder.find({ classroom: { $in: classroomIds } })
    .sort({ order: 1, createdAt: -1 })
    .lean();

  // 2b. Document Folders (Announcements / PDFs)
  const docFoldersQuery = ClassroomDocFolder.find({ classroom: { $in: classroomIds } })
    .sort({ order: 1, createdAt: -1 })
    .lean();

  // 3. Recordings (exclude heavy transcripts and session history, keep viewStats for watched progress)
  let recordingsQuery = ClassroomRecording.find({ classroom: { $in: classroomIds } });
  if (isList) {
    recordingsQuery = recordingsQuery.select('-transcript -viewStats.sessions');
  } else {
    recordingsQuery = recordingsQuery
      .select('-transcript -viewStats.sessions')
      .populate('uploadedBy', 'fullName')
      .populate('viewStats.student', 'fullName email');
  }
  recordingsQuery = recordingsQuery.sort({ createdAt: -1 }).lean();

  // 4. Announcements
  let announcementsQuery = ClassroomAnnouncement.find({ classroom: { $in: classroomIds } });
  if (isList) {
    announcementsQuery = announcementsQuery.select('_id classroom content attachments createdAt author folder');
  } else {
    announcementsQuery = announcementsQuery.populate('author', 'fullName role avatar').populate('folder', 'name');
  }
  announcementsQuery = announcementsQuery.sort({ createdAt: -1 }).lean();

  // 5. Quizzes
  let quizzesQuery = Quiz.find({ classroom: { $in: classroomIds } });
  if (!isStaff) {
    quizzesQuery = quizzesQuery.select('-questions.explanation -questions.options.isCorrect');
  }
  quizzesQuery = quizzesQuery.sort({ createdAt: -1 }).lean();

  // 6. Quiz Attempts
  let quizAttemptsQuery;
  if (studentId) {
    quizAttemptsQuery = QuizAttempt.find({
      classroom: { $in: classroomIds },
      student: studentId
    })
      .select('-answers -questionOrder')
      .sort({ createdAt: -1 })
      .lean();
  } else {
    quizAttemptsQuery = QuizAttempt.find({ classroom: { $in: classroomIds } })
      .select('-answers -questionOrder')
      .sort({ createdAt: -1 })
      .lean();
  }

  // 7. Join Requests aggregate count
  const joinRequestsQuery = ClassroomJoinRequest.aggregate([
    { $match: { classroom: { $in: classroomIds }, status: 'pending' } },
    { $group: { _id: '$classroom', count: { $sum: 1 } } }
  ]);

  // Execute all queries concurrently in parallel
  const [
    meetings,
    folders,
    docFolders,
    recordings,
    announcements,
    quizzes,
    quizAttempts,
    joinRequests
  ] = await Promise.all([
    meetingsQuery,
    foldersQuery,
    docFoldersQuery,
    recordingsQuery,
    announcementsQuery,
    quizzesQuery,
    quizAttemptsQuery,
    joinRequestsQuery
  ]);

  // Ensure students in recordings viewStats are also populated with names
  if (!isList && recordings.length > 0) {
    await manualPopulate(recordings, 'viewStats.student', 'fullName email');
  }

  if (studentId) {
    recordings.forEach(r => {
      if (Array.isArray(r.viewStats)) {
        r.viewStats = r.viewStats.filter(v => v.student && v.student.toString() === studentId);
      }
    });
  }

  const meetingsByClassroom = meetings.reduce((acc, meeting) => {
    if (meeting.classroom) {
      const key = meeting.classroom.toString();
      if (!acc[key]) acc[key] = [];
      acc[key].push(meeting);
    }
    return acc;
  }, {});

  const foldersByClassroom = folders.reduce((acc, folder) => {
    if (folder.classroom) {
      const key = folder.classroom.toString();
      if (!acc[key]) acc[key] = [];
      acc[key].push(folder);
    }
    return acc;
  }, {});

  const docFoldersByClassroom = (docFolders || []).reduce((acc, folder) => {
    if (folder.classroom) {
      const key = folder.classroom.toString();
      if (!acc[key]) acc[key] = [];
      acc[key].push(folder);
    }
    return acc;
  }, {});

  const recordingsByClassroom = recordings.reduce((acc, rec) => {
    if (rec.classroom) {
      const key = rec.classroom.toString();
      if (!acc[key]) acc[key] = [];
      acc[key].push(rec);
    }
    return acc;
  }, {});

  const announcementsByClassroom = announcements.reduce((acc, announcement) => {
    if (announcement.classroom) {
      const key = announcement.classroom.toString();
      if (!acc[key]) acc[key] = [];
      acc[key].push(announcement);
    }
    return acc;
  }, {});

  const quizzesByClassroom = quizzes.reduce((acc, q) => {
    if (q.classroom) {
      const key = q.classroom.toString();
      if (!acc[key]) acc[key] = [];
      acc[key].push(q);
    }
    return acc;
  }, {});

  const attemptsByQuiz = quizAttempts.reduce((acc, att) => {
    if (att.quiz) {
      const key = att.quiz.toString();
      if (!acc[key]) acc[key] = [];
      acc[key].push({
        ...att,
        id: att._id.toString(),
        studentName: att.student ? att.student.fullName : 'Student'
      });
    }
    return acc;
  }, {});

  const joinReqCountByClassroom = joinRequests.reduce((acc, req) => {
    acc[req._id.toString()] = req.count;
    return acc;
  }, {});

  const withDetails = list.map((classroom) => {
    const classroomIdStr = classroom._id.toString();

    return {
      ...classroom,
      meetings: (meetingsByClassroom[classroomIdStr] || []).map(m => ({
        ...m,
        id: m._id.toString(),
        attendees: Array.isArray(m.attendees) ? m.attendees : [],
        createdBy: typeof m.createdBy === 'object' && m.createdBy !== null
          ? (m.createdBy.fullName || m.createdBy.name || 'Admin')
          : (m.createdBy || 'Admin')
      })),
      pendingJoinRequestsCount: joinReqCountByClassroom[classroomIdStr] || 0,
      folders: (foldersByClassroom[classroomIdStr] || []).map(f => ({
        ...f,
        id: f._id.toString()
      })),
      docFolders: (docFoldersByClassroom[classroomIdStr] || []).map(f => ({
        ...f,
        id: f._id.toString()
      })),
      recordings: (recordingsByClassroom[classroomIdStr] || []).map(r => ({
        ...r,
        id: r._id.toString()
      })),
      announcements: (announcementsByClassroom[classroomIdStr] || []).map(announcement => ({
        ...announcement,
        id: announcement._id.toString(),
        folder: announcement.folder ? (announcement.folder._id || announcement.folder).toString() : null,
        author: typeof announcement.author === 'object' && announcement.author !== null
          ? (announcement.author.fullName || announcement.author.name || 'Admin')
          : (announcement.author || 'Admin')
      })),
      quizzes: (quizzesByClassroom[classroomIdStr] || []).map(q => ({
        ...q,
        id: q._id.toString(),
        attempts: attemptsByQuiz[q._id.toString()] || []
      }))
    };
  });

  return Array.isArray(classrooms) ? withDetails : withDetails[0];
};

const getStudentRefId = (studentRef) => {
  if (!studentRef) return '';
  if (studentRef._id) return studentRef._id.toString();
  return studentRef.toString();
};

// ─── Document Proxy & Streaming Helpers ──────────────────────────────────────────

/**
 * Streams a remote HTTP/HTTPS resource to the client with full Range support,
 * automatic redirect resolution (up to 5 hops), CORS, and inline preview headers.
 */
function streamRemoteUrl(targetUrl, req, res, options = {}, redirectCount = 0) {
  if (redirectCount > 5) {
    if (!res.headersSent) {
      return res.status(502).json({ success: false, message: 'Too many redirects while streaming document' });
    }
    return;
  }

  try {
    const parsed = new URL(targetUrl);
    const client = parsed.protocol === 'http:' ? http : https;

    const requestHeaders = {};
    if (req.headers.range) {
      requestHeaders['Range'] = req.headers.range;
    }
    if (options.headers) {
      Object.assign(requestHeaders, options.headers);
    }

    const remoteReq = client.get(targetUrl, { headers: requestHeaders }, (remoteRes) => {
      // Follow 301, 302, 303, 307, 308 redirects automatically
      if ([301, 302, 303, 307, 308].includes(remoteRes.statusCode) && remoteRes.headers.location) {
        remoteRes.resume();
        const nextUrl = new URL(remoteRes.headers.location, targetUrl).toString();
        return streamRemoteUrl(nextUrl, req, res, options, redirectCount + 1);
      }

      if (remoteRes.statusCode >= 400) {
        remoteRes.resume();
        if (typeof options.onErrorStatus === 'function') {
          return options.onErrorStatus(remoteRes.statusCode);
        }
        if (!res.headersSent) {
          return res.status(remoteRes.statusCode).json({
            success: false,
            message: `Remote storage returned HTTP ${remoteRes.statusCode}`
          });
        }
        return;
      }

      const filename = options.filename || 'document.pdf';
      const rawContentType = remoteRes.headers['content-type'] || 'application/pdf';
      const contentType = rawContentType.includes('pdf') ? 'application/pdf' : rawContentType;

      res.removeHeader('X-Frame-Options');
      res.setHeader('Content-Security-Policy', "frame-ancestors *;");
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
      res.removeHeader('Pragma');
      res.removeHeader('Expires');

      const origin = req.headers.origin;
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
      } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
      res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Accept-Ranges, Content-Range, Content-Type, ETag, Cache-Control');

      res.status(remoteRes.statusCode === 206 ? 206 : 200);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(filename)}"`);

      if (remoteRes.headers['content-length']) {
        res.setHeader('Content-Length', remoteRes.headers['content-length']);
      }
      if (remoteRes.headers['content-range']) {
        res.setHeader('Content-Range', remoteRes.headers['content-range']);
      }
      if (remoteRes.headers['etag']) {
        res.setHeader('ETag', remoteRes.headers['etag']);
      }

      req.on('close', () => {
        if (!res.writableEnded && remoteRes.destroy) {
          remoteRes.destroy();
        }
      });

      remoteRes.pipe(res);
    });

    remoteReq.on('error', (err) => {
      console.error('[Remote Stream Error]:', err.message);
      if (typeof options.onErrorStatus === 'function') {
        return options.onErrorStatus(500);
      }
      if (!res.headersSent) {
        res.status(502).json({ success: false, message: 'Failed to stream document: ' + err.message });
      }
    });
  } catch (err) {
    console.error('[streamRemoteUrl URL Parse Error]:', err.message);
    if (!res.headersSent) {
      res.status(400).json({ success: false, message: 'Invalid target document URL' });
    }
  }
}

/**
 * Streams an asset stored in Cloudinary server-side using authenticated signatures,
 * bypassing Cloudinary "Strict Transformations" and "PDF Delivery restriction" (deny / ACL failure).
 */
function streamCloudinaryAsset(publicIdOrUrl, req, res, fallbackFilename, options = {}) {
  let publicId = String(publicIdOrUrl || '').trim();
  let filename = fallbackFilename || 'document.pdf';

  // If publicId is a non-Cloudinary external URL, stream directly
  if (!publicId.includes('res.cloudinary.com') && (publicId.startsWith('http://') || publicId.startsWith('https://'))) {
    return streamRemoteUrl(publicId, req, res, { filename });
  }

  // Ensure Cloudinary configuration has cloud_name, api_key, api_secret
  const currentCloudName = cloudinary.config().cloud_name || process.env.CLOUDINARY_CLOUD_NAME;
  if (!currentCloudName) {
    cloudinary.config({ cloud_name: 'dakcghc4d' });
  }
  if (!cloudinary.config().api_key && process.env.CLOUDINARY_API_KEY) {
    cloudinary.config({
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET
    });
  }

  if (publicId.includes('res.cloudinary.com')) {
    const decoded = decodeURIComponent(publicId);
    const cloudMatch = decoded.match(/res\.cloudinary\.com\/([^/]+)/);
    if (cloudMatch && cloudMatch[1]) {
      cloudinary.config({ cloud_name: cloudMatch[1] });
    }
    const match = decoded.match(/\/upload\/(?:v\d+\/)?(?:s--[^/]+--\/)?(?:v\d+\/)?(.+?)(?:\?|$)/);
    if (match) {
      publicId = match[1];
    }
  }

  publicId = publicId.replace(/^\/+/, '');
  const basename = path.basename(publicId);
  if (basename && !fallbackFilename) {
    filename = basename.endsWith('.pdf') ? basename : `${basename}.pdf`;
  }

  const KNOWN_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.mp4', '.mov']);
  const rawExt = path.extname(publicId).toLowerCase();
  const hasKnownExt = KNOWN_EXTENSIONS.has(rawExt);

  const cleanPublicId = hasKnownExt ? publicId.slice(0, -rawExt.length) : publicId;
  const format = hasKnownExt ? rawExt.replace(/^\./, '') : 'pdf';

  // Tier 1: Signed Delivery URL (resource_type: image) - Standard for Cloudinary PDFs
  let signedImageUrl = '';
  try {
    signedImageUrl = cloudinary.url(cleanPublicId, {
      resource_type: 'image',
      format: format,
      type: 'upload',
      sign_url: true,
      secure: true,
    });
  } catch (e) {
    console.warn('[Cloudinary Signed Image URL Error]:', e.message);
  }

  // Tier 2: Private Download URL with Admin API timestamp signature
  let privateDownloadUrl = '';
  try {
    privateDownloadUrl = cloudinary.utils.private_download_url(cleanPublicId, format, {
      resource_type: 'image',
      type: 'upload',
    });
  } catch (e) {
    console.warn('[Cloudinary Private Download URL Error]:', e.message);
  }

  // Tier 3: Signed Delivery URL (resource_type: raw) - In case uploaded as raw
  let signedRawUrl = '';
  try {
    signedRawUrl = cloudinary.url(cleanPublicId, {
      resource_type: 'raw',
      type: 'upload',
      sign_url: true,
      secure: true,
    });
  } catch (e) {}

  const tryStream = (targetUrl, nextFallback) => {
    streamRemoteUrl(targetUrl, req, res, {
      filename,
      onErrorStatus: (status) => {
        console.warn(`[Cloudinary Stream] ${targetUrl.slice(0, 70)}... returned ${status}, falling back...`);
        nextFallback();
      }
    });
  };

  const tryBasicAuth = () => {
    const cloudConfig = cloudinary.config();
    const cName = cloudConfig.cloud_name || 'dakcghc4d';
    const candidateUrls = [];

    if (publicIdOrUrl.startsWith('http')) {
      candidateUrls.push(publicIdOrUrl);
    }
    candidateUrls.push(`https://res.cloudinary.com/${cName}/image/upload/${cleanPublicId}.${format}`);
    candidateUrls.push(`https://res.cloudinary.com/${cName}/image/upload/${cleanPublicId}`);
    candidateUrls.push(`https://res.cloudinary.com/${cName}/raw/upload/${cleanPublicId}.${format}`);
    candidateUrls.push(`https://res.cloudinary.com/${cName}/raw/upload/${cleanPublicId}`);
    if (format === 'pdf' && !cleanPublicId.endsWith('.pdf')) {
      candidateUrls.push(`https://res.cloudinary.com/${cName}/image/upload/${cleanPublicId}.pdf`);
      candidateUrls.push(`https://res.cloudinary.com/${cName}/raw/upload/${cleanPublicId}.pdf`);
    }

    if (cloudConfig.api_key && cloudConfig.api_secret) {
      const authHeader = 'Basic ' + Buffer.from(`${cloudConfig.api_key}:${cloudConfig.api_secret}`).toString('base64');
      const tryCandidate = (index) => {
        if (index >= candidateUrls.length) {
          if (typeof options.onCompleteFallback === 'function') {
            return options.onCompleteFallback();
          }
          if (!res.headersSent) {
            res.status(404).json({ success: false, message: 'Document not found in Cloudinary storage' });
          }
          return;
        }
        streamRemoteUrl(candidateUrls[index], req, res, {
          filename,
          headers: { Authorization: authHeader },
          onErrorStatus: () => tryCandidate(index + 1)
        });
      };
      tryCandidate(0);
    } else if (typeof options.onCompleteFallback === 'function') {
      return options.onCompleteFallback();
    } else if (!res.headersSent) {
      res.status(404).json({ success: false, message: 'Document not found in Cloudinary storage' });
    }
  };

  if (signedImageUrl) {
    tryStream(signedImageUrl, () => {
      if (privateDownloadUrl) {
        tryStream(privateDownloadUrl, () => {
          if (signedRawUrl) {
            tryStream(signedRawUrl, tryBasicAuth);
          } else {
            tryBasicAuth();
          }
        });
      } else if (signedRawUrl) {
        tryStream(signedRawUrl, tryBasicAuth);
      } else {
        tryBasicAuth();
      }
    });
  } else if (privateDownloadUrl) {
    tryStream(privateDownloadUrl, tryBasicAuth);
  } else {
    tryBasicAuth();
  }
}

/**
 * Streams an asset stored in Cloudflare R2 server-side using presigned GET URLs with native https.get.
 * Eliminates AWS SDK socket hangs on container environments and provides instant (<300ms) byte-range streaming.
 * Automatically falls back to Cloudinary if not found in R2.
 */
async function streamR2Asset(objectKey, req, res, fallbackFilename, options = {}) {
  let cleanKey = String(objectKey || '').trim();
  while (cleanKey.includes('%')) {
    try {
      const decoded = decodeURIComponent(cleanKey);
      if (decoded === cleanKey) break;
      cleanKey = decoded;
    } catch {
      break;
    }
  }
  cleanKey = cleanKey.replace(/^\/+/, '');
  const filename = fallbackFilename || path.basename(cleanKey) || 'document.pdf';
  const disposition = `inline; filename="${encodeURIComponent(filename)}"`;

  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', "frame-ancestors *;");
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
  res.removeHeader('Pragma');
  res.removeHeader('Expires');

  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Accept-Ranges, Content-Range, Content-Type, ETag, Cache-Control');

  try {
    const { generatePresignedGetUrl } = require('../config/cloudflare');
    const presignedUrl = await generatePresignedGetUrl(cleanKey, 7200, {
      responseContentType: 'application/pdf',
      responseContentDisposition: disposition,
    });

    const urlObj = new URL(presignedUrl);
    const requestOptions = {
      hostname: urlObj.hostname,
      port: 443,
      path: urlObj.pathname + urlObj.search,
      method: 'GET',
      headers: {
        'User-Agent': 'AxonAcademy-PDF-Proxy/1.0',
      },
    };
    if (req.headers.range) {
      requestOptions.headers['Range'] = req.headers.range;
    }

    const proxyReq = https.get(requestOptions, (remoteRes) => {
      // 404 or 403: file not found in R2, attempt Cloudinary fallback
      if (remoteRes.statusCode === 404 || remoteRes.statusCode === 403) {
        if (!options.skipCloudinaryFallback) {
          console.warn(`[R2 Stream] Key "${cleanKey}" returned ${remoteRes.statusCode} from R2, falling back to Cloudinary...`);
          return streamCloudinaryAsset(cleanKey, req, res, filename);
        }
        if (!res.headersSent) {
          return res.status(404).json({ success: false, message: 'Document not found in storage' });
        }
        return;
      }

      if (remoteRes.statusCode >= 400) {
        if (!options.skipCloudinaryFallback) {
          console.warn(`[R2 Stream] Key "${cleanKey}" returned ${remoteRes.statusCode} from R2, falling back to Cloudinary...`);
          return streamCloudinaryAsset(cleanKey, req, res, filename);
        }
        if (!res.headersSent) {
          return res.status(remoteRes.statusCode).json({ success: false, message: `Storage returned HTTP ${remoteRes.statusCode}` });
        }
        return;
      }

      res.status(remoteRes.statusCode || (req.headers.range ? 206 : 200));
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', remoteRes.headers['content-type'] || 'application/pdf');
      res.setHeader('Content-Disposition', disposition);
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
      if (remoteRes.headers['content-length']) res.setHeader('Content-Length', remoteRes.headers['content-length']);
      if (remoteRes.headers['content-range']) res.setHeader('Content-Range', remoteRes.headers['content-range']);
      if (remoteRes.headers['etag']) res.setHeader('ETag', remoteRes.headers['etag']);

      req.on('close', () => {
        if (!res.writableEnded && remoteRes.destroy) {
          remoteRes.destroy();
        }
      });

      remoteRes.pipe(res);
    });

    proxyReq.on('error', (netErr) => {
      console.warn(`[R2 Stream] Network error for "${cleanKey}": ${netErr.message}, falling back to Cloudinary...`);
      if (!options.skipCloudinaryFallback) {
        return streamCloudinaryAsset(cleanKey, req, res, filename);
      }
      if (!res.headersSent) {
        res.status(502).json({ success: false, message: 'Failed to stream document from R2: ' + netErr.message });
      }
    });
  } catch (err) {
    console.warn(`[R2 Stream] Presign error for "${cleanKey}": ${err.message}, falling back to Cloudinary...`);
    if (!options.skipCloudinaryFallback) {
      return streamCloudinaryAsset(cleanKey, req, res, filename);
    }
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: 'Failed to stream document: ' + err.message });
    }
  }
}

// ─── End Document Proxy Helpers ───────────────────────────────────────────────

// GET /r2-proxy → Stream or proxy download from R2 with server-side auth (with automatic Cloudinary fallback)
router.get('/r2-proxy', async (req, res, next) => {
  try {
    const { key, download, stream } = req.query;
    if (!key) {
      return res.status(400).json({ success: false, message: 'Missing key parameter' });
    }

    let objectKey = String(key).trim();
    while (objectKey.includes('%')) {
      try {
        const decoded = decodeURIComponent(objectKey);
        if (decoded === objectKey) break;
        objectKey = decoded;
      } catch {
        break;
      }
    }

    objectKey = objectKey.replace(/^\/+/, '');

    if (download === 'true') {
      return res.status(403).json({ success: false, message: 'Downloading documents is disabled' });
    }

    const filename = path.basename(objectKey) || 'document.pdf';

    // If key is a direct Cloudinary URL or a Cloudinary announcement key, route directly to Cloudinary streaming
    if (objectKey.includes('res.cloudinary.com') || objectKey.includes('announcement-')) {
      return streamCloudinaryAsset(objectKey, req, res, filename, {
        onCompleteFallback: () => streamR2Asset(objectKey, req, res, filename, { skipCloudinaryFallback: true })
      });
    }

    // Direct stream from R2 with presigned GET URL (Range support & automatic Cloudinary crossover)
    return streamR2Asset(objectKey, req, res, filename);
  } catch (error) {
    console.error('[R2 Proxy Outer Error]:', error);
    if (!res.headersSent) {
      return res.status(500).json({ success: false, message: error.message || 'Failed to stream document' });
    }
  }
});

// GET /files → Secure proxy for Cloudinary-hosted documents (with automatic R2 crossover fallback)
router.get('/files', async (req, res, next) => {
  try {
    const { url, key, filename } = req.query;
    const target = url || key;

    if (!target) {
      return res.status(400).json({ success: false, message: 'Missing ?url= or ?key= parameter' });
    }

    const decoded = decodeURIComponent(target);
    const safeFilename = filename || path.basename(decoded.split('?')[0]) || 'document.pdf';

    // If target clearly belongs to R2, stream from R2 directly
    if (decoded.includes('.r2.cloudflarestorage.com') || (decoded.startsWith('announcements/') && !decoded.includes('announcement-'))) {
      const r2Key = decoded.includes('.r2.cloudflarestorage.com')
        ? (decoded.match(/\/(announcements\/[^?#]+|classroom-assets\/[^?#]+)/)?.[1] || decoded)
        : decoded;
      return streamR2Asset(r2Key, req, res, safeFilename);
    }

    return streamCloudinaryAsset(decoded, req, res, safeFilename, {
      onCompleteFallback: () => {
        console.log(`[File Proxy] Not in Cloudinary, attempting R2 crossover for: ${decoded}`);
        return streamR2Asset(decoded, req, res, safeFilename, { skipCloudinaryFallback: true });
      }
    });
  } catch (error) {
    console.error('[File Proxy Error]:', error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: 'Failed to proxy file: ' + error.message });
    }
  }
});

// POST /upload-asset → Admin/Faculty: Upload a classroom asset (PDF) to Cloudflare R2 (with Cloudinary fallback)
router.post('/upload-asset', protect, restrictTo('admin', 'superadmin', 'faculty'), r2Upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    const originalName = req.file.originalname || 'document.pdf';
    const safeFilename = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `announcements/${Date.now()}-${safeFilename}`;

    // Step 1: Attempt Cloudflare R2 Upload
    try {
      const { uploadFileToCloudflareR2 } = require('../config/cloudflare');
      await uploadFileToCloudflareR2(
        req.file.buffer,
        objectKey,
        req.file.mimetype || 'application/pdf'
      );

      const proxyUrl = `/classrooms/r2-proxy?key=${encodeURIComponent(objectKey)}`;
      console.log('[Upload Asset] Uploaded to R2 successfully, objectKey:', objectKey);

      return res.json({
        success: true,
        url: proxyUrl,
        publicId: objectKey,
        name: originalName
      });
    } catch (r2Error) {
      console.warn('[Upload Asset] Cloudflare R2 upload failed, attempting Cloudinary fallback:', r2Error.message);
      
      // Step 2: Fallback to Cloudinary upload
      try {
        const { cloudinary } = require('../config/cloudinary');
        const uploadFromBuffer = () => new Promise((resolve, reject) => {
          const stream = cloudinary.uploader.upload_stream(
            {
              folder: 'announcements',
              resource_type: 'auto',
              public_id: `announcement-${Date.now()}-${safeFilename.replace(/\.[^/.]+$/, '')}`
            },
            (err, result) => {
              if (err) return reject(err);
              resolve(result);
            }
          );
          stream.end(req.file.buffer);
        });

        const cRes = await uploadFromBuffer();
        console.log('[Upload Asset] Fallback uploaded to Cloudinary successfully:', cRes.secure_url);

        return res.json({
          success: true,
          url: `/classrooms/files?url=${encodeURIComponent(cRes.secure_url)}`,
          publicId: cRes.public_id,
          name: originalName
        });
      } catch (cloudErr) {
        console.error('[Upload Asset] Both R2 and Cloudinary upload failed:', cloudErr);
        throw r2Error;
      }
    }
  } catch (error) {
    console.error('[Upload Asset] Error:', error);
    next(error);
  }
});

// GET /my → Student: get classrooms I'm enrolled in
router.get('/my', protect, async (req, res, next) => {
  try {
    const cacheKey = `my_${req.user._id.toString()}`;
    const cached = await getCachedDataWithRedis(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    // Find active classrooms where student is enrolled
    const classrooms = await Classroom.find({
      'students.student': req.user._id,
      status: 'active'
    })
      .populate('program')
      .populate('batch')
      .populate('instructors', 'fullName email avatar')
      .lean();

    // Filter students array in each classroom to only contain the logged-in student's record
    // to avoid querying user info for all other classmates in the list endpoint
    classrooms.forEach(c => {
      if (c.students) {
        c.students = c.students.filter(s => {
          const sId = s.student?._id ? s.student._id.toString() : s.student?.toString();
          return sId === req.user._id.toString();
        });
      }
    });

    res.setHeader('Cache-Control', 'private, no-store');
    const result = { success: true, classrooms: await attachClassroomDetails(classrooms, { studentId: req.user._id, isList: true }) };
    setCachedData(cacheKey, result);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

// GET /:id → Get classroom details + stats
router.get('/:id', protect, async (req, res, next) => {
  try {
    const isStudent = req.user.role === 'student';
    const cacheKey = `detail_${req.params.id}_${req.user._id.toString()}`;
    const cached = getCachedData(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const classroom = await Classroom.findById(req.params.id)
      .populate('program')
      .populate('batch')
      .populate('createdBy', 'fullName email')
      .populate('instructors', 'fullName email avatar')
      .lean();

    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    // Verify student is enrolled or user is admin/assigned faculty
    if (!verifyClassroomAccess(classroom, req.user, false)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    // For student, filter students array to avoid serializing 200+ other users
    if (isStudent && Array.isArray(classroom.students)) {
      classroom.students = classroom.students.filter(
        s => {
          const sId = s.student?._id ? s.student._id.toString() : s.student?.toString();
          return sId === req.user._id.toString();
        }
      );
    }

    res.setHeader('Cache-Control', 'private, no-store');
    const result = {
      success: true,
      classroom: await attachClassroomDetails(classroom, isStudent ? { studentId: req.user._id, isStaff: false } : { isStaff: true })
    };
    setCachedData(cacheKey, result);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

// GET /:id/announcements → Get classroom announcements (newest first)
router.get('/:id/announcements', protect, async (req, res, next) => {
  try {
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }
    if (!verifyClassroomAccess(classroom, req.user, false)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }
    const announcements = await ClassroomAnnouncement.find({ classroom: req.params.id })
      .populate('author', 'fullName role avatar')
      .sort({ createdAt: -1 });

    res.json({ success: true, announcements });
  } catch (error) {
    next(error);
  }
});

// Student only endpoint: mark announcement as read
// PUT /:id/announcements/:annoId/read → Student: mark announcement as read
router.put('/:id/announcements/:annoId/read', protect, async (req, res, next) => {
  try {
    const announcement = await ClassroomAnnouncement.findByIdAndUpdate(
      req.params.annoId,
      { $addToSet: { readBy: req.user._id } },
      { new: true }
    );
    res.json({ success: true, message: 'Announcement marked as read', announcement });
  } catch (error) {
    next(error);
  }
});

// GET /:id/join-status → Public: Check status of a student's join request by email
router.get('/:id/join-status', async (req, res, next) => {
  try {
    const { email } = req.query;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email query parameter is required.' });
    }
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found.' });
    }

    // 1. Check if user exists and is enrolled in the classroom
    const user = await User.findOne({ email: email.toLowerCase() });
    if (user) {
      const isEnrolled = classroom.students.some(s => s.student.toString() === user._id.toString());
      if (isEnrolled) {
        return res.json({ success: true, status: 'approved' });
      }
    }

    // 2. Check ClassroomJoinRequests
    const joinReq = await ClassroomJoinRequest.findOne({
      email: email.toLowerCase(),
      classroom: req.params.id
    }).sort({ createdAt: -1 });

    if (joinReq) {
      if (joinReq.status === 'approved' && !user) {
        return res.json({ success: true, status: 'none' });
      }
      return res.json({ success: true, status: joinReq.status });
    }

    res.json({ success: true, status: 'none' });
  } catch (error) {
    next(error);
  }
});

// POST /:id/join-request → Public: Student request to join classroom
router.post('/:id/join-request', async (req, res, next) => {
  try {
    const { fullName, email, phone, password } = req.body;
    if (!fullName || !email || !phone || !password) {
      return res.status(400).json({ success: false, message: 'All fields are required.' });
    }
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found.' });
    }

    // Check if phone number is already registered to someone else
    if (phone) {
      const existingPhone = await User.findOne({ phone: phone.trim() });
      if (existingPhone) {
        return res.status(400).json({ success: false, message: 'Phone number already registered to another user.' });
      }
    }

    // Check if they are already registered and enrolled
    const user = await User.findOne({ email: email.toLowerCase() });
    if (user) {
      const isEnrolled = classroom.students.some(s => s.student.toString() === user._id.toString());
      if (isEnrolled) {
        return res.status(400).json({ success: false, code: 'ALREADY_APPROVED', message: 'Your request has already been approved. Please login.' });
      }
    }

    const existingApprovedReq = await ClassroomJoinRequest.findOne({ email: email.toLowerCase(), classroom: req.params.id, status: 'approved' });
    if (existingApprovedReq) {
      if (user) {
        return res.status(400).json({ success: false, code: 'ALREADY_APPROVED', message: 'Your request has already been approved. Please login.' });
      } else {
        // User was deleted, so clean up all old join requests for this email in this classroom
        await ClassroomJoinRequest.deleteMany({ email: email.toLowerCase(), classroom: req.params.id });
      }
    }

    const existingReq = await ClassroomJoinRequest.findOne({ email: email.toLowerCase(), classroom: req.params.id, status: 'pending' });
    if (existingReq) {
      return res.status(400).json({ success: false, message: 'You already have a pending request for this classroom.' });
    }

    const request = await ClassroomJoinRequest.create({
      fullName,
      email,
      phone,
      rawPassword: typeof password === 'string' ? password.trim() : password,
      classroom: req.params.id
    });
    res.status(201).json({ success: true, message: 'Join request sent successfully. Awaiting admin approval.' });
  } catch (error) {
    next(error);
  }
});

// Admin-only endpoints
router.use(protect);
router.use(restrictTo('admin', 'superadmin', 'faculty'));

// POST / → Admin: create classroom
router.post('/', async (req, res, next) => {
  try {
    if (req.user.role === 'faculty') {
      return res.status(403).json({ success: false, message: 'Only administrators can create classrooms.' });
    }
    const { name, description, thumbnail, code, program, batch, maxStudents, settings, instructors } = req.body;

    if (!name || !code) {
      return res.status(400).json({ success: false, message: 'Classroom name and code are required' });
    }

    const existingClassroom = await Classroom.findOne({ code });
    if (existingClassroom) {
      return res.status(400).json({ success: false, message: 'Classroom code already exists' });
    }

    const refs = await normalizeClassroomRefs({ program, batch });

    const classroom = await Classroom.create({
      name,
      description,
      thumbnail,
      code,
      createdBy: req.user._id,
      program: refs.program,
      batch: refs.batch,
      maxStudents: maxStudents || 100,
      instructors: instructors || [],
      settings: settings || {
        allowQuizLeaderboard: false,
        allowStudentChat: true,
        notifyOnUpload: true
      }
    });

    await classroom.populate('program batch instructors');

    clearClassroomCache();
    res.status(201).json({ success: true, message: 'Classroom created successfully', classroom });
  } catch (error) {
    next(error);
  }
});

// GET / → Admin: list all classrooms
router.get('/', async (req, res, next) => {
  try {
    const { status, program } = req.query;
    const cacheKey = `all_${req.user._id.toString()}_${req.user.role}_${status || ''}_${program || ''}`;
    const cached = await getCachedDataWithRedis(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const filter = {};
    if (status) filter.status = status;
    if (program) filter.program = await resolveProgramId(program);

    if (req.user.role === 'faculty') {
      filter.instructors = req.user._id;
    }

    const classrooms = await Classroom.find(filter)
      .populate('program')
      .populate('batch')
      .populate('instructors', 'fullName email avatar')
      .sort({ createdAt: -1 })
      .lean();

    res.setHeader('Cache-Control', 'private, no-store');
    const result = { success: true, classrooms: await attachClassroomDetails(classrooms, { isList: true }) };
    setCachedData(cacheKey, result);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

// PUT /:id → Admin: update classroom info
router.put('/:id', async (req, res, next) => {
  try {
    if (req.user.role === 'faculty') {
      return res.status(403).json({ success: false, message: 'Only administrators can update classrooms.' });
    }
    const updates = await normalizeClassroomRefs(req.body);
    const classroom = await Classroom.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true }
    );
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }
    await classroom.populate('program batch instructors');
    res.json({ success: true, message: 'Classroom updated successfully', classroom });
  } catch (error) {
    next(error);
  }
});

// PUT /:id/archive → Admin: toggle classroom archive status (archive ↔ active)
router.put('/:id/archive', async (req, res, next) => {
  try {
    if (req.user.role === 'faculty') {
      return res.status(403).json({ success: false, message: 'Only administrators can archive classrooms.' });
    }
    const existing = await Classroom.findById(req.params.id).select('status');
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }
    const newStatus = existing.status === 'archived' ? 'active' : 'archived';
    const classroom = await Classroom.findByIdAndUpdate(
      req.params.id,
      { $set: { status: newStatus } },
      { new: true }
    ).populate('program batch instructors');
    clearClassroomCache();
    const msg = newStatus === 'archived' ? 'Classroom archived successfully' : 'Classroom restored successfully';
    res.json({ success: true, message: msg, classroom });
  } catch (error) {
    next(error);
  }
});

// DELETE /:id → Admin: delete (archive) classroom
router.delete('/:id', async (req, res, next) => {
  try {
    if (req.user.role === 'faculty') {
      return res.status(403).json({ success: false, message: 'Only administrators can delete classrooms.' });
    }
    const classroom = await Classroom.findByIdAndUpdate(
      req.params.id,
      { $set: { status: 'archived' } },
      { new: true }
    );
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }
    clearClassroomCache();
    res.json({ success: true, message: 'Classroom soft-deleted (archived) successfully' });
  } catch (error) {
    next(error);
  }
});

// GET /:id/students → Admin/Faculty: list all students in classroom
router.get('/:id/students', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const classroom = await Classroom.findById(req.params.id).lean();

    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, false)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    await manualPopulate(classroom, 'students.student', 'fullName email phone avatar role isVerified isActive');
    res.json({ success: true, students: classroom.students });
  } catch (error) {
    next(error);
  }
});

// POST /:id/students/add → Admin/Faculty: add student(s) by studentIds array or by batchId
router.post('/:id/students/add', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const { studentIds, batchId } = req.body;
    const classroom = await Classroom.findById(req.params.id);

    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    let usersToAdd = [];

    if (studentIds && Array.isArray(studentIds)) {
      usersToAdd = studentIds;
    } else if (batchId) {
      // Find all approved students assigned to this batch
      const requests = await StudentRequest.find({ batchAssigned: batchId, status: 'approved' });
      usersToAdd = requests.map(r => r.user.toString());
    }

    if (usersToAdd.length === 0) {
      return res.status(400).json({ success: false, message: 'No student IDs or batch ID provided' });
    }

    // Filter out students who are already in the classroom
    const currentStudentIds = classroom.students.map(s => s.student.toString());
    const newStudents = usersToAdd
      .filter(id => !currentStudentIds.includes(id))
      .map(id => ({ student: id, status: 'active', addedAt: new Date() }));

    if (newStudents.length > 0) {
      classroom.students.push(...newStudents);
      await classroom.save();
    }

    res.json({
      success: true,
      message: `Successfully added ${newStudents.length} new students to classroom`,
      classroom
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /:id/students/:studentId → Admin/Faculty: remove student from classroom
router.delete('/:id/students/:studentId', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    classroom.students = classroom.students.filter(s => s.student.toString() !== req.params.studentId);
    await classroom.save();

    res.json({ success: true, message: 'Student removed from classroom successfully', classroom });
  } catch (error) {
    next(error);
  }
});

// PUT /:id/students/:studentId/status → Admin/Faculty: hold/activate/remove student in classroom
router.put('/:id/students/:studentId/status', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const { status } = req.body; // active, removed, held
    if (!['active', 'removed', 'held'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status. Must be active, removed, or held.' });
    }

    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const studentRecord = classroom.students.find(s => s.student.toString() === req.params.studentId);
    if (!studentRecord) {
      return res.status(404).json({ success: false, message: 'Student not found in this classroom roster' });
    }

    studentRecord.status = status;
    await classroom.save();

    res.json({ success: true, message: `Student status inside classroom changed to ${status}`, classroom });
  } catch (error) {
    next(error);
  }
});

// POST /:id/announcements → Admin/Faculty: post announcement
router.post('/:id/announcements', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const { content, attachments, folderId } = req.body;
    const finalContent = (typeof content === 'string' && content.trim()) ||
      (Array.isArray(attachments) && attachments.length > 0 && attachments[0]?.name ? attachments[0].name : '') ||
      'Document Announcement';

    if (!finalContent) {
      return res.status(400).json({ success: false, message: 'Announcement content or document is required' });
    }

    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    let targetFolderId = null;
    if (folderId && mongoose.isValidObjectId(folderId)) {
      const docFolder = await ClassroomDocFolder.findOne({ _id: folderId, classroom: req.params.id });
      if (docFolder) targetFolderId = docFolder._id;
    }

    const announcement = await ClassroomAnnouncement.create({
      classroom: req.params.id,
      author: req.user._id,
      content: finalContent,
      folder: targetFolderId,
      attachments: attachments || []
    });

    // Auto-trigger non-blocking background PDF question extraction (pending_review) when GEMINI_API_KEY is available
    if (classroom.program && process.env.GEMINI_API_KEY && Array.isArray(attachments) && attachments.length > 0) {
      setImmediate(async () => {
        try {
          const GamePdfExtraction = require('../models/game/GamePdfExtraction');
          const { executePdfExtractionJob } = require('../services/game/pdfAiService');
          for (const att of attachments) {
            const name = att?.name || finalContent || '';
            const url = att?.url || '';
            const isPdf = att?.type === 'pdf' || name.toLowerCase().endsWith('.pdf') || url.toLowerCase().includes('.pdf');
            if (!isPdf || (!att?.cloudflareKey && !url)) continue;
            const job = await GamePdfExtraction.create({
              sourceType: 'classroom_announcement',
              program: classroom.program,
              classroom: classroom._id,
              announcementId: announcement._id,
              documentTitle: name || finalContent,
              documentUrl: url,
              cloudflareKey: att?.cloudflareKey || '',
              status: 'queued',
              startedBy: req.user._id,
            });
            await executePdfExtractionJob(job._id).catch((err) => {
              console.warn('[Auto PDF Game Extraction] Failed cleanly:', job._id, err.message);
            });
          }
        } catch (bgErr) {
          console.warn('[Auto PDF Game Extraction] Enqueue error:', bgErr.message);
        }
      });
    }

    // Update totalAnnouncements stat
    await Classroom.findByIdAndUpdate(req.params.id, {
      $inc: { 'stats.totalAnnouncements': 1 }
    });

    clearClassroomCache();

    // Populating author details
    const populated = await ClassroomAnnouncement.findById(announcement._id)
      .populate('author', 'fullName role avatar')
      .populate('folder', 'name');

    // Socket notify students in classroom
    try {
      const { getIO } = require('../config/socket');
      const io = getIO();
      io.to(`classroom:${req.params.id}`).emit('announcement:new', populated);
    } catch (socketErr) {
      console.log('[Socket Error] Could not emit announcement alert:', socketErr.message);
    }

    res.status(201).json({ success: true, message: 'Announcement posted successfully', announcement: populated });
  } catch (error) {
    next(error);
  }
});

// PUT /:id/students/:studentId/certificate → Admin: upload certificate link for a student
router.put('/:id/students/:studentId/certificate', protect, async (req, res, next) => {
  try {
    const { certificateUrl } = req.body;
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const studentRecord = classroom.students.find(s => s.student.toString() === req.params.studentId);
    if (!studentRecord) {
      return res.status(404).json({ success: false, message: 'Student not found in this classroom' });
    }

    studentRecord.certificateUrl = certificateUrl || undefined;
    await classroom.save();

    res.json({ success: true, message: 'Certificate link updated', classroom });
  } catch (error) {
    next(error);
  }
});

// DELETE /:id/announcements/:annoId → Admin/Faculty: delete announcement
router.delete('/:id/announcements/:annoId', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const announcement = await ClassroomAnnouncement.findByIdAndDelete(req.params.annoId);
    if (!announcement) {
      return res.status(404).json({ success: false, message: 'Announcement not found' });
    }

    // Decrement totalAnnouncements stat
    await Classroom.findByIdAndUpdate(req.params.id, {
      $inc: { 'stats.totalAnnouncements': -1 }
    });

    clearClassroomCache();

    res.json({ success: true, message: 'Announcement deleted successfully' });
  } catch (error) {
    next(error);
  }
});

// PUT /:id/announcements/:annoId/folder → Admin/Faculty: move announcement / PDF to a folder (or root if null)
router.put('/:id/announcements/:annoId/folder', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const { folderId } = req.body;
    let targetFolderId = null;
    if (folderId && mongoose.isValidObjectId(folderId)) {
      const docFolder = await ClassroomDocFolder.findOne({ _id: folderId, classroom: req.params.id });
      if (!docFolder) {
        return res.status(404).json({ success: false, message: 'Document folder not found in this classroom' });
      }
      targetFolderId = docFolder._id;
    }

    const announcement = await ClassroomAnnouncement.findOneAndUpdate(
      { _id: req.params.annoId, classroom: req.params.id },
      { $set: { folder: targetFolderId } },
      { new: true }
    ).populate('author', 'fullName role avatar').populate('folder', 'name');

    if (!announcement) {
      return res.status(404).json({ success: false, message: 'Announcement not found' });
    }

    clearClassroomCache();

    res.json({ success: true, message: 'Document folder updated successfully', announcement });
  } catch (error) {
    next(error);
  }
});

// POST /:id/doc-folders & POST /doc-folders → Admin/Faculty: create new document folder for PDF materials
const handleCreateDocFolderRoute = async (req, res, next) => {
  try {
    const classroomId = req.params.id || req.body.classroomId;
    const { name, description } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Folder name is required' });
    }
    if (!classroomId) {
      return res.status(400).json({ success: false, message: 'Classroom ID is required' });
    }

    const classroom = await Classroom.findById(classroomId);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const folder = await ClassroomDocFolder.create({
      name: name.trim(),
      description: description ? description.trim() : '',
      classroom: classroom._id,
      createdBy: req.user._id
    });

    clearClassroomCache();

    res.status(201).json({ success: true, folder: { ...folder.toObject(), id: folder._id.toString() } });
  } catch (error) {
    next(error);
  }
};

router.post('/:id/doc-folders', protect, restrictTo('admin', 'superadmin', 'faculty'), handleCreateDocFolderRoute);
router.post('/doc-folders', protect, restrictTo('admin', 'superadmin', 'faculty'), handleCreateDocFolderRoute);

// PUT /doc-folders/:folderId → Admin/Faculty: update document folder name/desc
router.put('/doc-folders/:folderId', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.folderId)) {
      return res.status(400).json({ success: false, message: 'Invalid folder ID' });
    }

    const folder = await ClassroomDocFolder.findById(req.params.folderId);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Document folder not found' });
    }

    const classroom = await Classroom.findById(folder.classroom);
    if (!classroom || !verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const { name, description } = req.body;
    if (name && name.trim()) folder.name = name.trim();
    if (description !== undefined) folder.description = description.trim();

    await folder.save();
    clearClassroomCache();

    res.json({ success: true, folder: { ...folder.toObject(), id: folder._id.toString() } });
  } catch (error) {
    next(error);
  }
});

// DELETE /doc-folders/:folderId → Admin/Faculty: delete document folder (announcements reset to folder: null)
router.delete('/doc-folders/:folderId', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.folderId)) {
      return res.status(400).json({ success: false, message: 'Invalid folder ID' });
    }

    const folder = await ClassroomDocFolder.findById(req.params.folderId);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Document folder not found' });
    }

    const classroom = await Classroom.findById(folder.classroom);
    if (!classroom || !verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    // Safely reset announcements inside this folder to root (folder: null) so no PDF is ever lost!
    await ClassroomAnnouncement.updateMany(
      { folder: folder._id },
      { $set: { folder: null } }
    );

    await folder.deleteOne();
    clearClassroomCache();

    res.json({ success: true, message: 'Document folder deleted successfully. Contained documents moved to root.' });
  } catch (error) {
    next(error);
  }
});

// GET /:id/join-requests → Admin: Get pending join requests
router.get('/:id/join-requests', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const requests = await ClassroomJoinRequest.find({ classroom: req.params.id, status: 'pending' }).sort({ createdAt: -1 });
    res.json({ success: true, requests });
  } catch (error) {
    next(error);
  }
});

// POST /:id/join-requests/:requestId/approve → Admin: Approve join request
router.post('/:id/join-requests/:requestId/approve', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const joinReq = await ClassroomJoinRequest.findOne({ _id: req.params.requestId, classroom: req.params.id, status: 'pending' });
    if (!joinReq) {
      return res.status(404).json({ success: false, message: 'Join request not found or already processed.' });
    }

    // Check if user exists
    let user = await User.findOne({ email: joinReq.email.toLowerCase() });

    if (!user) {
      // Check if the phone number is already registered to a different user
      if (joinReq.phone) {
        const existingPhone = await User.findOne({ phone: joinReq.phone.trim() });
        if (existingPhone) {
          return res.status(400).json({ success: false, message: `Phone number ${joinReq.phone} is already registered to another user.` });
        }
      }

      // 1. Generate student user ID: Axon + last 2 year digits + random letters + numbers
      const yearSuffix = String(new Date().getFullYear()).slice(-2);
      const randomLetters = String.fromCharCode(65 + Math.floor(Math.random() * 26), 65 + Math.floor(Math.random() * 26));
      const randomNumbers = String(Math.floor(1000 + Math.random() * 9000));
      const generatedUserId = `Axon${yearSuffix}${randomLetters}${randomNumbers}`;

      user = await User.create({
        fullName: joinReq.fullName,
        email: joinReq.email.toLowerCase(),
        phone: joinReq.phone,
        password: joinReq.rawPassword, // Hook will hash it
        userId: generatedUserId,
        role: 'student',
        isVerified: true,
        isActive: true
      });
    } else {
      // If user already exists, make sure they are verified, active, and update password if provided
      let needsSave = false;
      if (joinReq.rawPassword) {
        user.password = joinReq.rawPassword; // Pre-save hook will hash it
        needsSave = true;
      }
      if (!user.isVerified) {
        user.isVerified = true;
        needsSave = true;
      }
      if (!user.isActive) {
        user.isActive = true;
        needsSave = true;
      }
      if (needsSave) {
        await user.save();
      }

      // Also approve the StudentRequest if it exists
      const studentReq = await StudentRequest.findOne({ user: user._id });
      if (studentReq && studentReq.status !== 'approved') {
        studentReq.status = 'approved';
        if (!studentReq.timeline) studentReq.timeline = [];
        studentReq.timeline.push({
          status: 'approved',
          note: 'Approved via classroom join request',
          changedAt: new Date()
        });
        await studentReq.save();
      }
    }

    const isEnrolled = classroom.students.some(s => s.student.toString() === user._id.toString());

    if (!isEnrolled) {
      classroom.students.push({ student: user._id, status: 'active', addedAt: new Date() });
      await classroom.save();
    }

    joinReq.status = 'approved';
    const rawPass = joinReq.rawPassword;
    joinReq.rawPassword = ''; // Clear it
    await joinReq.save();

    // Send email
    try {
      await sendWelcomeEmail(user, rawPass);
    } catch (e) {
      console.error('Failed to send welcome email:', e);
    }

    res.json({ success: true, message: 'Request approved and student added successfully.' });
  } catch (error) {
    next(error);
  }
});

// POST /:id/join-requests/:requestId/reject → Admin: Reject join request
router.post('/:id/join-requests/:requestId/reject', protect, restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom) {
      return res.status(404).json({ success: false, message: 'Classroom not found' });
    }

    if (!verifyClassroomAccess(classroom, req.user, true)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this classroom' });
    }

    const joinReq = await ClassroomJoinRequest.findOne({ _id: req.params.requestId, classroom: req.params.id, status: 'pending' });
    if (!joinReq) {
      return res.status(404).json({ success: false, message: 'Join request not found or already processed.' });
    }
    joinReq.status = 'rejected';
    joinReq.rawPassword = ''; // Clear it
    await joinReq.save();
    res.json({ success: true, message: 'Request rejected successfully.' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
