const mongoose = require('mongoose');
const Classroom = require('../../models/Classroom');
const Program = require('../../models/Program');
const Enrollment = require('../../models/Enrollment');
const GameAuditLog = require('../../models/game/GameAuditLog');

function isAdminUser(user) {
  return Boolean(user && ['admin', 'superadmin'].includes(user.role));
}

function isStaffUser(user) {
  return Boolean(user && ['admin', 'superadmin', 'faculty'].includes(user.role));
}

function getCreatorSnapshot(user) {
  return {
    name: String(user?.fullName || user?.email || 'Member').trim(),
    loginId: String(user?.userId || user?.email || user?._id || '').trim(),
    role: String(user?.role || 'student').trim(),
  };
}

/**
 * Returns Program documents the authenticated user is authorized to access in Game Mode.
 * - Admins/Superadmins: all published & draft programs
 * - Faculty: programs linked to classrooms they instruct (or all active programs if no instructor assignment restricts them)
 * - Students: programs from active classrooms where they are enrolled or active Enrollment records
 */
async function getUserAccessiblePrograms(user) {
  if (!user || !user._id) return [];

  if (isAdminUser(user)) {
    return Program.find({ status: { $ne: 'archived' } }).sort({ title: 1 }).lean();
  }

  if (user.role === 'faculty') {
    const clsList = await Classroom.find({
      status: 'active',
      $or: [
        { instructors: user._id },
        { instructors: { $size: 0 } },
      ],
    }).select('program').lean();

    const programIds = [...new Set(clsList.map((c) => c.program && String(c.program)).filter(Boolean))];
    if (programIds.length > 0) {
      return Program.find({ _id: { $in: programIds }, status: { $ne: 'archived' } }).sort({ title: 1 }).lean();
    }
    return Program.find({ isPublished: true, status: { $ne: 'archived' } }).sort({ title: 1 }).lean();
  }

  // Student: inspect active Classroom rosters + Enrollment records
  const [classrooms, enrollments] = await Promise.all([
    Classroom.find({
      status: 'active',
      students: {
        $elemMatch: {
          student: user._id,
          status: { $nin: ['removed', 'held'] },
        },
      },
    }).select('program name').lean(),
    Enrollment.find({
      student: user._id,
      status: { $in: ['active', 'completed'] },
    }).select('program').lean(),
  ]);

  const idSet = new Set();
  classrooms.forEach((c) => {
    if (c.program) idSet.add(String(c.program));
  });
  enrollments.forEach((e) => {
    if (e.program) idSet.add(String(e.program));
  });

  if (idSet.size === 0) return [];
  return Program.find({ _id: { $in: Array.from(idSet) }, status: { $ne: 'archived' } }).sort({ title: 1 }).lean();
}

async function canUserAccessProgram(user, programId) {
  if (!user || !programId || !mongoose.Types.ObjectId.isValid(programId)) return false;
  if (isAdminUser(user)) return true;
  const accessible = await getUserAccessiblePrograms(user);
  return accessible.some((p) => String(p._id) === String(programId));
}

async function canStaffManageProgram(user, programId) {
  if (!user || !programId || !mongoose.Types.ObjectId.isValid(programId)) return false;
  if (isAdminUser(user)) return true;
  if (user.role !== 'faculty') return false;

  const assignedClass = await Classroom.findOne({
    program: programId,
    status: 'active',
    $or: [
      { instructors: user._id },
      { instructors: { $size: 0 } },
    ],
  }).select('_id').lean();

  return Boolean(assignedClass);
}

async function logGameAudit(user, { action, targetType = '', targetId = '', program = null, gameType = null, levelNumber = null, summary = '', metadata = {} }) {
  try {
    if (!user || !user._id) return;
    await GameAuditLog.create({
      actor: user._id,
      actorSnapshot: getCreatorSnapshot(user),
      action,
      targetType,
      targetId: String(targetId || ''),
      program: program || null,
      gameType,
      levelNumber,
      summary,
      metadata,
    });
  } catch (err) {
    console.warn('[GameAuditLog] Failed to record audit entry:', err.message);
  }
}

module.exports = {
  isAdminUser,
  isStaffUser,
  getCreatorSnapshot,
  getUserAccessiblePrograms,
  canUserAccessProgram,
  canStaffManageProgram,
  logGameAudit,
};
