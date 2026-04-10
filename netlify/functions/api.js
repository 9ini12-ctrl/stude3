const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false,
});

const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

const ok = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
const bad = (statusCode, message, details) => ok(statusCode, { success: false, message, details });

const jsonBody = (event) => {
  try {
    return event.body ? JSON.parse(event.body) : {};
  } catch {
    return {};
  }
};

async function query(text, params = []) {
  return pool.query(text, params);
}

function signToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, gender: user.gender, full_name: user.full_name, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function getToken(event) {
  const auth = event.headers.authorization || event.headers.Authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  return auth.slice(7);
}

async function requireAuth(event) {
  const token = getToken(event);
  if (!token) throw { status: 401, message: 'يجب تسجيل الدخول أولاً.' };
  if (!process.env.JWT_SECRET) throw { status: 500, message: 'JWT_SECRET غير مهيأ في البيئة.' };

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    throw { status: 401, message: 'انتهت الجلسة أو التوكن غير صالح.' };
  }

  const { rows } = await query(
    'SELECT id, full_name, email, role, gender, active FROM users WHERE id = $1 LIMIT 1',
    [payload.id]
  );
  if (!rows[0] || !rows[0].active) throw { status: 401, message: 'المستخدم غير متاح.' };
  return rows[0];
}

function requireRole(user, roles) {
  if (!roles.includes(user.role)) {
    throw { status: 403, message: 'ليس لديك صلاحية لهذه العملية.' };
  }
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, Number(value || 0)));
}

function learnerTrackGender(learner, supervisorMap) {
  const supervisor = supervisorMap.get(learner.supervisor_id);
  return supervisor?.gender || learner.supervisor_gender || 'male';
}

function buildLearnerStats({ learner, recitations, attendance, tasks, exam, supervisorMap }) {
  const trackGender = learnerTrackGender(learner, supervisorMap);
  const recComplete = learner.is_graduated ? 30 : recitations.filter((r) => r.completed).length;
  const recTarget = trackGender === 'female' ? 15 : 30;
  const recitationPercent = learner.is_graduated ? 100 : clampPercent((recComplete / recTarget) * 100);

  const attendanceComplete = attendance.filter((d) => d.present).length;
  const preComplete = attendance.filter((d) => d.pre_test).length;
  const postComplete = attendance.filter((d) => d.post_test).length;
  const attendancePercent = clampPercent((attendanceComplete / 12) * 100);
  const prePercent = clampPercent((preComplete / 12) * 100);
  const postPercent = clampPercent((postComplete / 12) * 100);
  const testsPercent = clampPercent(((prePercent + postPercent) / 2));

  const tasksComplete = tasks.filter((t) => t.completed).length;
  const tasksPercent = clampPercent((tasksComplete / 8) * 100);
  const finalExamPercent = clampPercent(exam?.score || 0);

  const overallPercent = clampPercent(
    recitationPercent * 0.4 + testsPercent * 0.25 + tasksPercent * 0.2 + finalExamPercent * 0.15
  );

  return {
    recitationPercent,
    attendancePercent,
    prePercent,
    postPercent,
    testsPercent,
    tasksPercent,
    finalExamPercent,
    overallPercent,
    recComplete,
    recTarget,
    attendanceComplete,
    preComplete,
    postComplete,
    tasksComplete,
  };
}

async function fetchUsers(filters = {}) {
  const clauses = [];
  const params = [];
  if (filters.role) {
    params.push(filters.role);
    clauses.push(`role = $${params.length}`);
  }
  if (filters.gender) {
    params.push(filters.gender);
    clauses.push(`gender = $${params.length}`);
  }
  if (filters.active !== undefined) {
    params.push(filters.active);
    clauses.push(`active = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT id, full_name, email, role, gender, active, created_at FROM users ${where} ORDER BY created_at DESC`,
    params
  );
  return rows;
}

async function fetchLearnerBundle(user, options = {}) {
  const params = [];
  const clauses = [];

  if (options.learnerId) {
    params.push(options.learnerId);
    clauses.push(`l.id = $${params.length}`);
  }

  if (user) {
    if (user.role === 'supervisor') {
      params.push(user.id);
      clauses.push(`l.supervisor_id = $${params.length}`);
    }
    if (user.role === 'reader') {
      params.push(user.id);
      clauses.push(`l.reader_id = $${params.length}`);
      clauses.push(`l.is_graduated = false`);
    }
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const learnersRes = await query(
    `SELECT
      l.id,
      l.full_name,
      l.supervisor_id,
      l.reader_id,
      l.is_graduated,
      l.created_at,
      su.full_name AS supervisor_name,
      su.gender AS supervisor_gender,
      re.full_name AS reader_name
    FROM learners l
    JOIN users su ON su.id = l.supervisor_id
    LEFT JOIN users re ON re.id = l.reader_id
    ${where}
    ORDER BY l.created_at DESC`,
    params
  );

  const learners = learnersRes.rows;
  if (!learners.length) {
    return { learners: [], supervisors: [], readers: [], statsMap: new Map() };
  }

  const learnerIds = learners.map((row) => row.id);
  const supervisorIds = [...new Set(learners.map((row) => row.supervisor_id))];
  const readerIds = [...new Set(learners.map((row) => row.reader_id).filter(Boolean))];

  const [recitationsRes, attendanceRes, tasksRes, examsRes, supervisorsRes, readersRes] = await Promise.all([
    query('SELECT learner_id, part_number, completed FROM recitations WHERE learner_id = ANY($1::uuid[]) ORDER BY part_number ASC', [learnerIds]),
    query('SELECT learner_id, day_number, present, pre_test, post_test FROM attendance WHERE learner_id = ANY($1::uuid[]) ORDER BY day_number ASC', [learnerIds]),
    query('SELECT learner_id, task_number, completed FROM performance_tasks WHERE learner_id = ANY($1::uuid[]) ORDER BY task_number ASC', [learnerIds]),
    query('SELECT learner_id, score FROM final_exams WHERE learner_id = ANY($1::uuid[])', [learnerIds]),
    query('SELECT id, full_name, email, role, gender FROM users WHERE id = ANY($1::uuid[])', [supervisorIds]),
    readerIds.length ? query('SELECT id, full_name, email, role, gender FROM users WHERE id = ANY($1::uuid[])', [readerIds]) : { rows: [] },
  ]);

  const byLearner = (rows) => rows.reduce((acc, row) => {
    acc[row.learner_id] ||= [];
    acc[row.learner_id].push(row);
    return acc;
  }, {});

  const recitationsMap = byLearner(recitationsRes.rows);
  const attendanceMap = byLearner(attendanceRes.rows);
  const tasksMap = byLearner(tasksRes.rows);
  const examsMap = new Map(examsRes.rows.map((row) => [row.learner_id, row]));
  const supervisorMap = new Map(supervisorsRes.rows.map((row) => [row.id, row]));
  const readerMap = new Map(readersRes.rows.map((row) => [row.id, row]));

  const statsMap = new Map();
  const hydratedLearners = learners.map((learner) => {
    const recitations = recitationsMap[learner.id] || [];
    const attendance = attendanceMap[learner.id] || [];
    const tasks = tasksMap[learner.id] || [];
    const exam = examsMap.get(learner.id) || { score: 0 };
    const stats = buildLearnerStats({ learner, recitations, attendance, tasks, exam, supervisorMap });
    statsMap.set(learner.id, stats);
    return {
      ...learner,
      track_gender: learnerTrackGender(learner, supervisorMap),
      recitations,
      attendance,
      tasks,
      final_exam: exam,
      stats,
      supervisor: supervisorMap.get(learner.supervisor_id) || null,
      reader: learner.reader_id ? readerMap.get(learner.reader_id) || null : null,
    };
  });

  return {
    learners: hydratedLearners,
    supervisors: supervisorsRes.rows,
    readers: readersRes.rows,
    statsMap,
  };
}

function buildOverview(learners) {
  const sections = {
    male: { label: 'المعلمين', total: 0, graduated: 0, recitationAvg: 0, testsAvg: 0, tasksAvg: 0, finalAvg: 0, overallAvg: 0 },
    female: { label: 'المعلمات', total: 0, graduated: 0, recitationAvg: 0, testsAvg: 0, tasksAvg: 0, finalAvg: 0, overallAvg: 0 },
  };

  for (const learner of learners) {
    const key = learner.track_gender === 'female' ? 'female' : 'male';
    const target = sections[key];
    target.total += 1;
    target.graduated += learner.is_graduated ? 1 : 0;
    target.recitationAvg += learner.stats.recitationPercent;
    target.testsAvg += learner.stats.testsPercent;
    target.tasksAvg += learner.stats.tasksPercent;
    target.finalAvg += learner.stats.finalExamPercent;
    target.overallAvg += learner.stats.overallPercent;
  }

  Object.values(sections).forEach((section) => {
    const total = section.total || 1;
    section.recitationAvg = clampPercent(section.recitationAvg / total);
    section.testsAvg = clampPercent(section.testsAvg / total);
    section.tasksAvg = clampPercent(section.tasksAvg / total);
    section.finalAvg = clampPercent(section.finalAvg / total);
    section.overallAvg = clampPercent(section.overallAvg / total);
  });

  const generalTotal = sections.male.total + sections.female.total;
  const general = {
    label: 'التقرير العام',
    total: generalTotal,
    graduated: sections.male.graduated + sections.female.graduated,
    recitationAvg: generalTotal ? clampPercent((sections.male.recitationAvg * sections.male.total + sections.female.recitationAvg * sections.female.total) / generalTotal) : 0,
    testsAvg: generalTotal ? clampPercent((sections.male.testsAvg * sections.male.total + sections.female.testsAvg * sections.female.total) / generalTotal) : 0,
    tasksAvg: generalTotal ? clampPercent((sections.male.tasksAvg * sections.male.total + sections.female.tasksAvg * sections.female.total) / generalTotal) : 0,
    finalAvg: generalTotal ? clampPercent((sections.male.finalAvg * sections.male.total + sections.female.finalAvg * sections.female.total) / generalTotal) : 0,
    overallAvg: generalTotal ? clampPercent((sections.male.overallAvg * sections.male.total + sections.female.overallAvg * sections.female.total) / generalTotal) : 0,
  };

  return { male: sections.male, female: sections.female, general };
}

async function handleBootstrap(event) {
  if (!process.env.BOOTSTRAP_TOKEN) return bad(500, 'BOOTSTRAP_TOKEN غير مهيأ في البيئة.');
  const body = jsonBody(event);
  const { token, full_name, email, password } = body;
  if (token !== process.env.BOOTSTRAP_TOKEN) return bad(403, 'رمز التهيئة غير صحيح.');
  if (!full_name || !email || !password) return bad(400, 'الاسم والبريد وكلمة المرور مطلوبة.');

  const countRes = await query(`SELECT COUNT(*)::int AS total FROM users WHERE role = 'admin'`);
  if (countRes.rows[0].total > 0) return bad(409, 'تمت تهيئة المدير الرئيسي مسبقًا.');

  const password_hash = await bcrypt.hash(password, 10);
  const insert = await query(
    `INSERT INTO users (full_name, email, password_hash, role, gender)
     VALUES ($1, LOWER($2), $3, 'admin', 'male')
     RETURNING id, full_name, email, role, gender`,
    [full_name, email, password_hash]
  );
  const user = insert.rows[0];
  const authToken = signToken(user);
  return ok(201, { success: true, message: 'تم إنشاء المدير الرئيسي بنجاح.', user, token: authToken });
}

async function handleLogin(event) {
  const body = jsonBody(event);
  const { email, password } = body;
  if (!email || !password) return bad(400, 'البريد الإلكتروني وكلمة المرور مطلوبان.');

  const { rows } = await query(
    'SELECT id, full_name, email, password_hash, role, gender, active FROM users WHERE email = LOWER($1) LIMIT 1',
    [email]
  );
  const user = rows[0];
  if (!user || !user.active) return bad(401, 'بيانات الدخول غير صحيحة.');

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) return bad(401, 'بيانات الدخول غير صحيحة.');

  const authToken = signToken(user);
  return ok(200, {
    success: true,
    token: authToken,
    user: { id: user.id, full_name: user.full_name, email: user.email, role: user.role, gender: user.gender },
  });
}

async function handleMe(event) {
  const user = await requireAuth(event);
  return ok(200, { success: true, user });
}

async function handleUsersGet(event, user, url) {
  if (user.role === 'reader') return bad(403, 'لا تملك صلاحية عرض المستخدمين.');
  const role = url.searchParams.get('role');
  let gender = url.searchParams.get('gender');
  if (user.role === 'supervisor') {
    gender = user.gender;
  }
  const users = await fetchUsers({ role, gender, active: true });
  return ok(200, { success: true, users });
}

async function handleUsersPost(event, user) {
  requireRole(user, ['admin']);
  const body = jsonBody(event);
  const { full_name, email, password, role, gender } = body;
  if (!full_name || !email || !password || !role || !gender) {
    return bad(400, 'الاسم والبريد وكلمة المرور والدور والجنس مطلوبة.');
  }
  if (!['admin', 'supervisor', 'reader'].includes(role)) return bad(400, 'الدور غير صالح.');
  if (!['male', 'female'].includes(gender)) return bad(400, 'الجنس غير صالح.');

  const password_hash = await bcrypt.hash(password, 10);
  const insert = await query(
    `INSERT INTO users (full_name, email, password_hash, role, gender)
     VALUES ($1, LOWER($2), $3, $4, $5)
     RETURNING id, full_name, email, role, gender, active, created_at`,
    [full_name, email, password_hash, role, gender]
  );
  return ok(201, { success: true, user: insert.rows[0], message: 'تم إنشاء المستخدم بنجاح.' });
}

async function handleLearnersGet(event, user) {
  const bundle = await fetchLearnerBundle(user);
  return ok(200, { success: true, learners: bundle.learners, overview: buildOverview(bundle.learners) });
}

async function handleLearnersPost(event, user) {
  requireRole(user, ['admin', 'supervisor']);
  const body = jsonBody(event);
  const { full_name, reader_id, is_graduated = false, supervisor_id } = body;
  if (!full_name) return bad(400, 'اسم المعلم/المعلمة مطلوب.');

  let targetSupervisorId = supervisor_id || user.id;
  let targetSupervisorGender = user.gender;

  if (user.role === 'admin') {
    if (!supervisor_id) return bad(400, 'يجب تحديد المشرف/المشرفة من قبل المدير.');
    const supervisorRes = await query(
      `SELECT id, role, gender FROM users WHERE id = $1 AND role = 'supervisor' LIMIT 1`,
      [supervisor_id]
    );
    if (!supervisorRes.rows[0]) return bad(400, 'المشرف المحدد غير صالح.');
    targetSupervisorGender = supervisorRes.rows[0].gender;
  }

  let safeReaderId = reader_id || null;
  if (safeReaderId) {
    const readerRes = await query(
      `SELECT id, role, gender FROM users WHERE id = $1 AND role = 'reader' AND active = true LIMIT 1`,
      [safeReaderId]
    );
    const reader = readerRes.rows[0];
    if (!reader) return bad(400, 'المقرئ/المقرئة المحدد غير صالح.');
    if (reader.gender !== targetSupervisorGender) {
      return bad(400, 'يجب أن يكون المقرئ/المقرئة من نفس مسار المشرف/المشرفة.');
    }
  }

  const insert = await query(
    `INSERT INTO learners (full_name, supervisor_id, reader_id, is_graduated)
     VALUES ($1, $2, $3, $4)
     RETURNING id, full_name, supervisor_id, reader_id, is_graduated, created_at`,
    [full_name, targetSupervisorId, safeReaderId, Boolean(is_graduated)]
  );
  return ok(201, { success: true, learner: insert.rows[0], message: 'تمت إضافة المعلم/المعلمة بنجاح.' });
}

async function handleLearnersDelete(user, learnerId) {
  requireRole(user, ['admin', 'supervisor']);
  const res = await query(
    `SELECT l.id, l.supervisor_id FROM learners l WHERE l.id = $1 LIMIT 1`,
    [learnerId]
  );
  const learner = res.rows[0];
  if (!learner) return bad(404, 'المعلم/المعلمة غير موجود.');
  if (user.role === 'supervisor' && learner.supervisor_id !== user.id) {
    return bad(403, 'يمكنك حذف من يتبعون لك فقط.');
  }
  await query('DELETE FROM learners WHERE id = $1', [learnerId]);
  return ok(200, { success: true, message: 'تم الحذف النهائي بنجاح.' });
}

async function handleAttendanceUpsert(event, user) {
  requireRole(user, ['admin', 'supervisor']);
  const body = jsonBody(event);
  const { learner_id, records } = body;
  if (!learner_id || !Array.isArray(records)) return bad(400, 'البيانات غير مكتملة.');

  const ownerCheck = await query('SELECT supervisor_id FROM learners WHERE id = $1', [learner_id]);
  const learner = ownerCheck.rows[0];
  if (!learner) return bad(404, 'المعلم/المعلمة غير موجود.');
  if (user.role === 'supervisor' && learner.supervisor_id !== user.id) return bad(403, 'لا تملك صلاحية التعديل.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const row of records) {
      await client.query(
        `UPDATE attendance
         SET present = $3, pre_test = $4, post_test = $5, updated_at = NOW()
         WHERE learner_id = $1 AND day_number = $2`,
        [learner_id, row.day_number, !!row.present, !!row.pre_test, !!row.post_test]
      );
    }
    await client.query('COMMIT');
    return ok(200, { success: true, message: 'تم حفظ التسجيل اليومي.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function handleTasksUpsert(event, user) {
  requireRole(user, ['admin', 'supervisor']);
  const body = jsonBody(event);
  const { learner_id, tasks } = body;
  if (!learner_id || !Array.isArray(tasks)) return bad(400, 'البيانات غير مكتملة.');

  const ownerCheck = await query('SELECT supervisor_id FROM learners WHERE id = $1', [learner_id]);
  const learner = ownerCheck.rows[0];
  if (!learner) return bad(404, 'المعلم/المعلمة غير موجود.');
  if (user.role === 'supervisor' && learner.supervisor_id !== user.id) return bad(403, 'لا تملك صلاحية التعديل.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const row of tasks) {
      await client.query(
        `UPDATE performance_tasks
         SET completed = $3, updated_at = NOW()
         WHERE learner_id = $1 AND task_number = $2`,
        [learner_id, row.task_number, !!row.completed]
      );
    }
    await client.query('COMMIT');
    return ok(200, { success: true, message: 'تم حفظ المهام الأدائية.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function handleFinalExamUpsert(event, user) {
  requireRole(user, ['admin', 'supervisor']);
  const body = jsonBody(event);
  const { learner_id, score } = body;
  if (!learner_id || score === undefined) return bad(400, 'البيانات غير مكتملة.');

  const ownerCheck = await query('SELECT supervisor_id FROM learners WHERE id = $1', [learner_id]);
  const learner = ownerCheck.rows[0];
  if (!learner) return bad(404, 'المعلم/المعلمة غير موجود.');
  if (user.role === 'supervisor' && learner.supervisor_id !== user.id) return bad(403, 'لا تملك صلاحية التعديل.');

  await query(
    'UPDATE final_exams SET score = $2, updated_at = NOW() WHERE learner_id = $1',
    [learner_id, clampPercent(score)]
  );
  return ok(200, { success: true, message: 'تم حفظ درجة الاختبار النهائي.' });
}

async function handleRecitationToggle(event, user) {
  requireRole(user, ['reader']);
  const body = jsonBody(event);
  const { learner_id, part_number, completed } = body;
  if (!learner_id || !part_number) return bad(400, 'البيانات غير مكتملة.');

  const ownerCheck = await query(
    'SELECT id FROM learners WHERE id = $1 AND reader_id = $2 AND is_graduated = false',
    [learner_id, user.id]
  );
  if (!ownerCheck.rows[0]) return bad(403, 'لا تملك صلاحية التعديل على هذا السجل.');

  await query(
    `UPDATE recitations
     SET completed = $3, updated_at = NOW()
     WHERE learner_id = $1 AND part_number = $2`,
    [learner_id, part_number, !!completed]
  );
  return ok(200, { success: true, message: 'تم تحديث الجزء.' });
}

async function handleReportsPublic() {
  const bundle = await fetchLearnerBundle(null);
  return ok(200, { success: true, overview: buildOverview(bundle.learners), generated_at: new Date().toISOString() });
}

async function handler(event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { ...headers, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS' }, body: '' };
  }

  try {
    if (!process.env.DATABASE_URL) return bad(500, 'DATABASE_URL غير مهيأ في البيئة.');

    const rawPath = event.path.replace(/^\/\.netlify\/functions\/api/, '') || '/';
    const path = rawPath.endsWith('/') && rawPath.length > 1 ? rawPath.slice(0, -1) : rawPath;

    if (event.httpMethod === 'POST' && path === '/bootstrap') return handleBootstrap(event);
    if (event.httpMethod === 'POST' && path === '/login') return handleLogin(event);
    if (event.httpMethod === 'GET' && path === '/public/reports') return handleReportsPublic();

    const user = await requireAuth(event);

    if (event.httpMethod === 'GET' && path === '/me') return handleMe(event);
    if (event.httpMethod === 'GET' && path === '/users') return handleUsersGet(event, user, new URL(event.rawUrl || `https://example.com${event.path}${event.rawQuery ? `?${event.rawQuery}` : ''}`));
    if (event.httpMethod === 'POST' && path === '/users') return handleUsersPost(event, user);
    if (event.httpMethod === 'GET' && path === '/learners') return handleLearnersGet(event, user);
    if (event.httpMethod === 'POST' && path === '/learners') return handleLearnersPost(event, user);
    if (event.httpMethod === 'POST' && path === '/attendance/upsert') return handleAttendanceUpsert(event, user);
    if (event.httpMethod === 'POST' && path === '/tasks/upsert') return handleTasksUpsert(event, user);
    if (event.httpMethod === 'POST' && path === '/final-exam/upsert') return handleFinalExamUpsert(event, user);
    if (event.httpMethod === 'POST' && path === '/recitations/toggle') return handleRecitationToggle(event, user);

    const learnerDeleteMatch = path.match(/^\/learners\/([a-f0-9-]+)$/i);
    if (event.httpMethod === 'DELETE' && learnerDeleteMatch) {
      return handleLearnersDelete(user, learnerDeleteMatch[1]);
    }

    return bad(404, 'المسار غير موجود.');
  } catch (error) {
    console.error(error);
    return bad(error.status || 500, error.message || 'حدث خطأ غير متوقع.', error.details || null);
  }
}

exports.handler = handler;
