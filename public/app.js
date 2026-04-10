const API_BASE = '/api';
const storageKey = 'rukhsat_mumaris_token';

const appState = {
  token: localStorage.getItem(storageKey) || '',
  user: null,
  learners: [],
  overview: null,
  publicOverview: null,
  users: [],
  readers: [],
  loading: false,
  flash: null,
};

const $ = (selector, scope = document) => scope.querySelector(selector);

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setToken(token) {
  appState.token = token || '';
  if (token) localStorage.setItem(storageKey, token);
  else localStorage.removeItem(storageKey);
}

function getProgressTone(percent) {
  if (percent < 40) return { bar: 'bg-rose-500', soft: 'bg-rose-100 text-rose-700 border-rose-200' };
  if (percent < 70) return { bar: 'bg-amber-400', soft: 'bg-amber-100 text-amber-700 border-amber-200' };
  return { bar: 'bg-emerald-500', soft: 'bg-emerald-100 text-emerald-700 border-emerald-200' };
}

function progressBar(percent, label = '') {
  const safe = Math.max(0, Math.min(100, Number(percent || 0)));
  const tone = getProgressTone(safe);
  return `
    <div>
      <div class="mb-1 flex items-center justify-between text-xs font-bold text-slate-500">
        <span>${label}</span>
        <span>${safe.toFixed(0)}%</span>
      </div>
      <div class="progress-track h-3 rounded-full bg-slate-100">
        <div class="h-full rounded-full ${tone.bar} transition-all duration-700" style="width:${safe}%"></div>
      </div>
    </div>
  `;
}

function circularProgress(percent, label = '') {
  const safe = Math.max(0, Math.min(100, Number(percent || 0)));
  const tone = safe < 40 ? '#f43f5e' : safe < 70 ? '#f59e0b' : '#10b981';
  return `
    <div class="flex items-center gap-4">
      <div class="flex h-20 w-20 items-center justify-center rounded-full bg-white shadow-inner" style="background: conic-gradient(${tone} ${safe}%, #e2e8f0 0)">
        <div class="flex h-14 w-14 items-center justify-center rounded-full bg-white text-sm font-black text-slate-700">${safe.toFixed(0)}%</div>
      </div>
      <div>
        <p class="text-xs font-bold text-slate-500">${label}</p>
        <p class="text-lg font-black text-slate-900">نسبة الإنجاز</p>
      </div>
    </div>
  `;
}

function metricCard(title, value, subtitle, percent) {
  const tone = getProgressTone(percent ?? value);
  return `
    <div class="fade-in rounded-3xl border ${tone.soft} bg-white/90 p-5 shadow-soft">
      <div class="flex items-start justify-between gap-4">
        <div>
          <p class="text-sm font-bold text-slate-500">${title}</p>
          <p class="mt-2 text-3xl font-black text-slate-900">${Number(value || 0).toFixed(0)}%</p>
          <p class="mt-1 text-xs leading-6 text-slate-500">${subtitle || ''}</p>
        </div>
        <span class="rounded-2xl border px-3 py-1 text-xs font-black ${tone.soft}">محدث</span>
      </div>
      <div class="mt-4">${progressBar(percent ?? value, '')}</div>
    </div>
  `;
}

function sectionHeader(title, subtitle = '', actions = '') {
  return `
    <div class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 class="text-2xl font-black text-slate-900">${title}</h2>
        ${subtitle ? `<p class="mt-1 text-sm leading-7 text-slate-500">${subtitle}</p>` : ''}
      </div>
      ${actions || ''}
    </div>
  `;
}

function pageShell(user, innerHtml) {
  const roleLabel = user.role === 'admin'
    ? 'مدير المشروع'
    : user.role === 'supervisor'
      ? (user.gender === 'female' ? 'المشرفة' : 'المشرف')
      : (user.gender === 'female' ? 'المقرئة' : 'المقرئ');

  return `
    <header class="mb-8 rounded-3xl border border-white/70 bg-white/85 p-5 shadow-soft backdrop-blur">
      <div class="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
        <div class="flex items-center gap-4">
          <img src="./assets/logo-platform.svg" alt="شعار المنصة" class="h-16 w-16 rounded-2xl border border-brand-100 bg-white p-2" />
          <div>
            <p class="text-sm font-bold text-brand-600">لوحة التحكم</p>
            <h1 class="text-2xl font-black text-slate-900">منصة رخصة ممارس</h1>
            <p class="mt-1 text-sm text-slate-600">مرحبًا ${escapeHtml(user.full_name)} — ${roleLabel}</p>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <a href="./index.html" class="rounded-2xl border border-brand-200 bg-white px-4 py-2 text-sm font-bold text-brand-700">الصفحة العامة</a>
          <button id="logout-btn" class="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-bold text-white">تسجيل الخروج</button>
        </div>
      </div>
    </header>
    ${appState.flash ? `<div class="mb-5 rounded-2xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm font-bold text-brand-700">${escapeHtml(appState.flash)}</div>` : ''}
    ${innerHtml}
  `;
}

function skeletonCards(count = 3) {
  return Array.from({ length: count }).map(() => `
    <div class="animate-pulse rounded-3xl border border-slate-100 bg-white p-5 shadow-soft">
      <div class="h-4 w-28 rounded bg-slate-200"></div>
      <div class="mt-4 h-8 w-20 rounded bg-slate-200"></div>
      <div class="mt-6 h-3 w-full rounded bg-slate-100"></div>
    </div>
  `).join('');
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (appState.token) headers.Authorization = `Bearer ${appState.token}`;
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || 'حدث خطأ في الاتصال.');
  }
  return data;
}

function flash(message) {
  appState.flash = message;
  renderApp();
  window.clearTimeout(window.__flashTimeout);
  window.__flashTimeout = window.setTimeout(() => {
    appState.flash = null;
    renderApp();
  }, 2500);
}

function getTerms(user = appState.user) {
  const female = user?.gender === 'female';
  return {
    learnerSingle: female ? 'معلمة' : 'معلم',
    learnerPlural: female ? 'معلمات' : 'معلمين',
    readerSingle: female ? 'مقرئة' : 'مقرئ',
    supervisorSingle: female ? 'مشرفة' : 'مشرف',
  };
}

async function loadPublicOverview() {
  const container = $('#public-overview');
  if (!container) return;
  container.innerHTML = skeletonCards(3);
  try {
    const res = await fetch(`${API_BASE}/public/reports`);
    const data = await res.json();
    appState.publicOverview = data.overview;
    renderPublicOverview();
  } catch (error) {
    container.innerHTML = `<div class="rounded-3xl border border-rose-100 bg-rose-50 p-6 text-sm font-bold text-rose-700">تعذر تحميل التقارير العامة.</div>`;
  }
}

function renderOverviewCards(overview) {
  const cards = [
    { title: 'تقرير المعلمين', ...overview.male },
    { title: 'تقرير المعلمات', ...overview.female },
    { title: 'التقرير العام', ...overview.general },
  ];
  return cards.map((card) => `
    <section class="fade-in rounded-3xl border border-brand-100 bg-white/90 p-6 shadow-soft">
      <div class="flex items-start justify-between gap-4">
        <div>
          <h3 class="text-xl font-black text-slate-900">${card.title}</h3>
          <p class="mt-2 text-sm leading-7 text-slate-500">إجمالي المسجلين: <span class="font-black text-slate-900">${card.total}</span> — المجازون/الخريجون: <span class="font-black text-slate-900">${card.graduated}</span></p>
        </div>
        ${circularProgress(card.overallAvg, 'المحصلة النهائية')}
      </div>
      <div class="mt-6 grid gap-3">
        ${progressBar(card.recitationAvg, 'نسبة الأجزاء')}
        ${progressBar(card.testsAvg, 'نسبة الاختبارات القبلية/البعدية')}
        ${progressBar(card.tasksAvg, 'نسبة المهام الأدائية')}
        ${progressBar(card.finalAvg, 'متوسط الاختبار النهائي')}
      </div>
    </section>
  `).join('');
}

function renderPublicOverview() {
  const container = $('#public-overview');
  if (!container || !appState.publicOverview) return;
  container.innerHTML = renderOverviewCards(appState.publicOverview);
}

function loginView() {
  return `
    <div class="grid gap-6 lg:grid-cols-[1.1fr,0.9fr]">
      <section class="rounded-3xl border border-brand-100 bg-white/90 p-8 shadow-soft">
        <div class="mb-8 flex items-center gap-4">
          <img src="./assets/logo-platform.svg" alt="شعار المنصة" class="h-16 w-16 rounded-2xl border border-brand-100 bg-white p-2" />
          <div>
            <p class="text-sm font-bold text-brand-600">لوحة الدخول</p>
            <h1 class="text-3xl font-black text-slate-900">تسجيل الدخول</h1>
          </div>
        </div>
        <form id="login-form" class="space-y-4">
          <div>
            <label class="mb-2 block text-sm font-bold text-slate-700">البريد الإلكتروني</label>
            <input name="email" type="email" required class="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 outline-none ring-0 transition focus:border-brand-400" placeholder="admin@example.com" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-bold text-slate-700">كلمة المرور</label>
            <input name="password" type="password" required class="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 outline-none ring-0 transition focus:border-brand-400" placeholder="••••••••" />
          </div>
          <button class="w-full rounded-2xl bg-brand-500 px-5 py-3 text-sm font-black text-white transition hover:bg-brand-600">دخول</button>
        </form>
      </section>
      <section class="rounded-3xl border border-brand-100 bg-white/90 p-8 shadow-soft">
        <h2 class="text-2xl font-black text-slate-900">تهيئة أول مدير</h2>
        <p class="mt-2 text-sm leading-7 text-slate-500">استخدم هذه البطاقة مرة واحدة فقط عند أول تشغيل للنظام، ثم أنشئ بقية المستخدمين من لوحة المدير.</p>
        <form id="bootstrap-form" class="mt-6 space-y-4">
          <div>
            <label class="mb-2 block text-sm font-bold text-slate-700">رمز التهيئة</label>
            <input name="token" required class="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 outline-none transition focus:border-brand-400" placeholder="BOOTSTRAP_TOKEN" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-bold text-slate-700">اسم المدير</label>
            <input name="full_name" required class="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 outline-none transition focus:border-brand-400" placeholder="مدير المشروع" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-bold text-slate-700">البريد الإلكتروني</label>
            <input name="email" type="email" required class="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 outline-none transition focus:border-brand-400" placeholder="owner@example.com" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-bold text-slate-700">كلمة المرور</label>
            <input name="password" type="password" required class="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 outline-none transition focus:border-brand-400" placeholder="كلمة مرور قوية" />
          </div>
          <button class="w-full rounded-2xl border border-brand-200 bg-brand-50 px-5 py-3 text-sm font-black text-brand-700 transition hover:bg-brand-100">إنشاء المدير الرئيسي</button>
        </form>
      </section>
    </div>
  `;
}

function adminDashboard() {
  const overview = appState.overview || { male: {}, female: {}, general: {} };
  const supervisors = appState.users.filter((u) => u.role === 'supervisor');
  const readers = appState.users.filter((u) => u.role === 'reader');

  return pageShell(appState.user, `
    <section class="space-y-8">
      <div>
        ${sectionHeader('التقارير الرئيسية', 'متوسطات الأداء لجميع المسارات.')}
        <div class="grid gap-5 lg:grid-cols-3">${renderOverviewCards(overview)}</div>
      </div>

      <div class="grid gap-6 xl:grid-cols-[0.9fr,1.1fr]">
        <section class="rounded-3xl border border-brand-100 bg-white/90 p-6 shadow-soft">
          ${sectionHeader('إضافة مستخدم جديد', 'أنشئ مشرفين ومشرفات ومقرئين ومقرئات.')}
          <form id="create-user-form" class="grid gap-4 md:grid-cols-2">
            <div>
              <label class="mb-2 block text-sm font-bold text-slate-700">الاسم الكامل</label>
              <input name="full_name" required class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
            </div>
            <div>
              <label class="mb-2 block text-sm font-bold text-slate-700">البريد الإلكتروني</label>
              <input name="email" type="email" required class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
            </div>
            <div>
              <label class="mb-2 block text-sm font-bold text-slate-700">كلمة المرور</label>
              <input name="password" type="password" required class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
            </div>
            <div>
              <label class="mb-2 block text-sm font-bold text-slate-700">الدور</label>
              <select name="role" class="w-full rounded-2xl border border-slate-200 px-4 py-3">
                <option value="supervisor">مشرف / مشرفة</option>
                <option value="reader">مقرئ / مقرئة</option>
                <option value="admin">مدير إضافي</option>
              </select>
            </div>
            <div>
              <label class="mb-2 block text-sm font-bold text-slate-700">الجنس</label>
              <select name="gender" class="w-full rounded-2xl border border-slate-200 px-4 py-3">
                <option value="male">رجال</option>
                <option value="female">نساء</option>
              </select>
            </div>
            <div class="md:col-span-2">
              <button class="w-full rounded-2xl bg-brand-500 px-5 py-3 text-sm font-black text-white">إنشاء المستخدم</button>
            </div>
          </form>
        </section>

        <section class="rounded-3xl border border-brand-100 bg-white/90 p-6 shadow-soft">
          ${sectionHeader('ملخص المستخدمين', `عدد المشرفين: ${supervisors.length} — عدد المقرئين/المقرئات: ${readers.length}`)}
          <div class="grid gap-4 lg:grid-cols-2">
            ${renderUsersList('المشرفون والمشرفات', supervisors)}
            ${renderUsersList('المقرئون والمقرئات', readers)}
          </div>
        </section>
      </div>

      <section class="rounded-3xl border border-brand-100 bg-white/90 p-6 shadow-soft">
        ${sectionHeader('قائمة جميع المعلمين والمعلمات', 'عرض تفصيلي للحالة الحالية.')}
        ${renderLearnerSummaryTable(appState.learners, true)}
      </section>
    </section>
  `);
}

function renderUsersList(title, users) {
  return `
    <div class="rounded-3xl border border-slate-100 bg-slate-50 p-4">
      <h3 class="text-lg font-black text-slate-900">${title}</h3>
      <div class="mt-4 space-y-3 max-h-80 overflow-auto">
        ${users.length ? users.map((user) => `
          <div class="rounded-2xl border border-slate-200 bg-white p-4">
            <p class="font-black text-slate-900">${escapeHtml(user.full_name)}</p>
            <p class="mt-1 text-xs text-slate-500">${escapeHtml(user.email)}</p>
            <div class="mt-3 flex flex-wrap gap-2 text-xs font-bold">
              <span class="rounded-full bg-brand-50 px-3 py-1 text-brand-700">${user.role === 'reader' ? (user.gender === 'female' ? 'مقرئة' : 'مقرئ') : user.role === 'supervisor' ? (user.gender === 'female' ? 'مشرفة' : 'مشرف') : 'مدير'}</span>
            </div>
          </div>
        `).join('') : `<p class="rounded-2xl bg-white p-4 text-sm text-slate-500">لا توجد بيانات بعد.</p>`}
      </div>
    </div>
  `;
}

function renderLearnerSummaryTable(learners, adminView = false) {
  if (!learners.length) {
    return `<div class="rounded-3xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm font-bold text-slate-500">لا توجد بيانات لعرضها.</div>`;
  }

  return `
    <div class="overflow-hidden rounded-3xl border border-slate-100">
      <div class="overflow-auto">
        <table class="min-w-full divide-y divide-slate-100 bg-white text-sm">
          <thead class="bg-slate-50 text-slate-600">
            <tr>
              <th class="px-4 py-3 text-right font-black">الاسم</th>
              <th class="px-4 py-3 text-right font-black">المسار</th>
              ${adminView ? '<th class="px-4 py-3 text-right font-black">المشرف</th>' : ''}
              <th class="px-4 py-3 text-right font-black">الأجزاء</th>
              <th class="px-4 py-3 text-right font-black">الاختبارات</th>
              <th class="px-4 py-3 text-right font-black">المهام</th>
              <th class="px-4 py-3 text-right font-black">النهائي</th>
              <th class="px-4 py-3 text-right font-black">الإجمالي</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${learners.map((learner) => `
              <tr>
                <td class="px-4 py-4 align-top">
                  <p class="font-black text-slate-900">${escapeHtml(learner.full_name)}</p>
                  <p class="mt-1 text-xs text-slate-500">${learner.is_graduated ? 'مجاز / خريج' : 'نشط'}</p>
                </td>
                <td class="px-4 py-4">${learner.track_gender === 'female' ? 'المعلمات' : 'المعلمين'}</td>
                ${adminView ? `<td class="px-4 py-4">${escapeHtml(learner.supervisor_name || '-')}</td>` : ''}
                <td class="px-4 py-4">${learner.stats.recitationPercent.toFixed(0)}%</td>
                <td class="px-4 py-4">${learner.stats.testsPercent.toFixed(0)}%</td>
                <td class="px-4 py-4">${learner.stats.tasksPercent.toFixed(0)}%</td>
                <td class="px-4 py-4">${learner.stats.finalExamPercent.toFixed(0)}%</td>
                <td class="px-4 py-4 font-black text-brand-700">${learner.stats.overallPercent.toFixed(0)}%</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function supervisorDashboard() {
  const terms = getTerms();
  const readerOptions = appState.readers
    .filter((user) => user.gender === appState.user.gender)
    .map((reader) => `<option value="${reader.id}">${escapeHtml(reader.full_name)}</option>`)
    .join('');

  return pageShell(appState.user, `
    <section class="space-y-8">
      <div>
        ${sectionHeader(`تقرير ${terms.learnerPlural}`, `إجمالي السجلات التابعة لك: ${appState.learners.length}`)}
        <div class="grid gap-5 lg:grid-cols-3">${renderOverviewCards(appState.overview)}</div>
      </div>

      <div class="grid gap-6 xl:grid-cols-[0.9fr,1.1fr]">
        <section class="rounded-3xl border border-brand-100 bg-white/90 p-6 shadow-soft">
          ${sectionHeader(`إضافة ${terms.learnerSingle}`, `سيتم ربط ${terms.learnerSingle} تلقائيًا بمسار ${terms.learnerPlural}.`)}
          <form id="create-learner-form" class="space-y-4">
            <div>
              <label class="mb-2 block text-sm font-bold text-slate-700">اسم ${terms.learnerSingle}</label>
              <input name="full_name" required class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
            </div>
            <div>
              <label class="mb-2 block text-sm font-bold text-slate-700">${terms.readerSingle} التابع</label>
              <select name="reader_id" class="w-full rounded-2xl border border-slate-200 px-4 py-3">
                <option value="">بدون ${terms.readerSingle}</option>
                ${readerOptions}
              </select>
            </div>
            <label class="flex items-center gap-3 rounded-2xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700">
              <input name="is_graduated" type="checkbox" class="h-4 w-4 rounded border-slate-300 text-brand-600" />
              ${terms.learnerSingle} مجاز/خريج (يحصل على 100٪ في الأجزاء ولا يظهر عند ${terms.readerSingle})
            </label>
            <button class="w-full rounded-2xl bg-brand-500 px-5 py-3 text-sm font-black text-white">إضافة ${terms.learnerSingle}</button>
          </form>
        </section>

        <section class="rounded-3xl border border-brand-100 bg-white/90 p-6 shadow-soft">
          ${sectionHeader(`تقرير ${terms.learnerPlural}`, 'مؤشرات عامة مختصرة لجميع التابعين.')}
          ${renderLearnerSummaryTable(appState.learners)}
        </section>
      </div>

      <section>
        ${sectionHeader(`${terms.learnerPlural} بالتفصيل`, 'إدارة التسجيل اليومي والمهام والاختبار النهائي لكل سجل.')}
        <div class="space-y-6">
          ${appState.learners.length ? appState.learners.map(renderSupervisorLearnerCard).join('') : `<div class="rounded-3xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm font-bold text-slate-500">لا يوجد ${terms.learnerPlural} بعد.</div>`}
        </div>
      </section>
    </section>
  `);
}

function renderSupervisorLearnerCard(learner) {
  const terms = learner.track_gender === 'female'
    ? { learnerSingle: 'معلمة', learnerPlural: 'معلمات', readerSingle: 'مقرئة' }
    : { learnerSingle: 'معلم', learnerPlural: 'معلمين', readerSingle: 'مقرئ' };

  return `
    <article class="fade-in rounded-3xl border border-brand-100 bg-white/90 p-6 shadow-soft">
      <div class="grid gap-6 xl:grid-cols-[1.2fr,0.8fr]">
        <div>
          <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 class="text-xl font-black text-slate-900">${escapeHtml(learner.full_name)}</h3>
              <p class="mt-1 text-sm leading-7 text-slate-500">${learner.is_graduated ? `${terms.learnerSingle} مجاز/خريج` : `${terms.learnerSingle} مرتبط بـ ${escapeHtml(learner.reader_name || `بدون ${terms.readerSingle}`)}`}</p>
            </div>
            <button data-delete-learner="${learner.id}" class="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-black text-rose-700">حذف نهائي</button>
          </div>

          <div class="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            ${metricCard('الأجزاء', learner.stats.recitationPercent, `${learner.stats.recComplete}/${learner.stats.recTarget}`, learner.stats.recitationPercent)}
            ${metricCard('الاختبارات', learner.stats.testsPercent, `قبلي ${learner.stats.prePercent.toFixed(0)}% • بعدي ${learner.stats.postPercent.toFixed(0)}%`, learner.stats.testsPercent)}
            ${metricCard('المهام', learner.stats.tasksPercent, `${learner.stats.tasksComplete}/8`, learner.stats.tasksPercent)}
            <div class="fade-in rounded-3xl border border-brand-100 bg-brand-50/70 p-5 shadow-soft">${circularProgress(learner.stats.overallPercent, 'النتيجة النهائية')}</div>
          </div>
        </div>

        <div class="rounded-3xl border border-slate-100 bg-slate-50 p-5">
          <h4 class="text-lg font-black text-slate-900">الاختبار النهائي</h4>
          <form class="mt-4 space-y-4" data-final-exam-form="${learner.id}">
            <input name="score" type="number" min="0" max="100" value="${Number(learner.final_exam?.score || 0)}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 text-lg font-black" />
            <button class="w-full rounded-2xl bg-slate-900 px-4 py-3 text-sm font-black text-white">حفظ الدرجة</button>
          </form>
          <div class="mt-5">${progressBar(learner.stats.finalExamPercent, 'درجة النهائي')}</div>
        </div>
      </div>

      <div class="mt-6 grid gap-6 xl:grid-cols-2">
        <section class="rounded-3xl border border-slate-100 bg-slate-50 p-5">
          <div class="mb-4 flex items-center justify-between">
            <h4 class="text-lg font-black text-slate-900">التسجيل اليومي (12 يوم)</h4>
            <button data-save-attendance="${learner.id}" class="rounded-2xl bg-brand-500 px-4 py-2 text-sm font-black text-white">حفظ</button>
          </div>
          <div class="overflow-auto">
            <table class="min-w-full text-sm">
              <thead>
                <tr class="text-slate-500">
                  <th class="px-3 py-2 text-right font-black">اليوم</th>
                  <th class="px-3 py-2 text-center font-black">حضور</th>
                  <th class="px-3 py-2 text-center font-black">قبلي</th>
                  <th class="px-3 py-2 text-center font-black">بعدي</th>
                </tr>
              </thead>
              <tbody>
                ${learner.attendance.map((row) => `
                  <tr class="border-t border-slate-200" data-attendance-row="${learner.id}">
                    <td class="px-3 py-2 font-black text-slate-700">${row.day_number}</td>
                    <td class="px-3 py-2 text-center"><input data-key="present" data-day="${row.day_number}" type="checkbox" ${row.present ? 'checked' : ''} class="h-4 w-4 rounded border-slate-300 text-brand-600" /></td>
                    <td class="px-3 py-2 text-center"><input data-key="pre_test" data-day="${row.day_number}" type="checkbox" ${row.pre_test ? 'checked' : ''} class="h-4 w-4 rounded border-slate-300 text-brand-600" /></td>
                    <td class="px-3 py-2 text-center"><input data-key="post_test" data-day="${row.day_number}" type="checkbox" ${row.post_test ? 'checked' : ''} class="h-4 w-4 rounded border-slate-300 text-brand-600" /></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <section class="rounded-3xl border border-slate-100 bg-slate-50 p-5">
          <div class="mb-4 flex items-center justify-between">
            <h4 class="text-lg font-black text-slate-900">المهام الأدائية (8)</h4>
            <button data-save-tasks="${learner.id}" class="rounded-2xl bg-brand-500 px-4 py-2 text-sm font-black text-white">حفظ</button>
          </div>
          <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-tasks-grid="${learner.id}">
            ${learner.tasks.map((task) => `
              <label class="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700">
                <input data-task="${task.task_number}" type="checkbox" ${task.completed ? 'checked' : ''} class="h-4 w-4 rounded border-slate-300 text-brand-600" />
                المهمة ${task.task_number}
              </label>
            `).join('')}
          </div>
        </section>
      </div>
    </article>
  `;
}

function readerDashboard() {
  const terms = getTerms();
  return pageShell(appState.user, `
    <section class="space-y-8">
      <div>
        ${sectionHeader(`تقرير ${terms.learnerPlural}`, `السجلات الظاهرة لك فقط، ولا تشمل المجازين/الخريجين.`)}
        <div class="grid gap-5 lg:grid-cols-3">${renderOverviewCards(appState.overview)}</div>
      </div>

      <section>
        ${sectionHeader(`تسجيل الأجزاء للـ${terms.learnerPlural}`, 'اضغط على الجزء لتفعيله أو إلغائه. التحديث ينعكس مباشرة عند المشرف والإدارة.')}
        <div class="space-y-6">
          ${appState.learners.length ? appState.learners.map(renderReaderLearnerCard).join('') : `<div class="rounded-3xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm font-bold text-slate-500">لا توجد سجلات مرتبطة بك حاليًا.</div>`}
        </div>
      </section>
    </section>
  `);
}

function renderReaderLearnerCard(learner) {
  return `
    <article class="fade-in rounded-3xl border border-brand-100 bg-white/90 p-6 shadow-soft">
      <div class="mb-5 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h3 class="text-xl font-black text-slate-900">${escapeHtml(learner.full_name)}</h3>
          <p class="mt-1 text-sm text-slate-500">المشرف: ${escapeHtml(learner.supervisor_name || '-')}</p>
        </div>
        <div class="rounded-2xl border border-brand-100 bg-brand-50 px-4 py-3">${circularProgress(learner.stats.recitationPercent, 'إنجاز الأجزاء')}</div>
      </div>
      <div class="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-10">
        ${learner.recitations.map((part) => `
          <button type="button" data-toggle-part="${learner.id}" data-part="${part.part_number}" data-completed="${part.completed ? '1' : '0'}" class="rounded-2xl border px-3 py-4 text-sm font-black transition ${part.completed ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50'}">
            ${part.part_number}
          </button>
        `).join('')}
      </div>
    </article>
  `;
}

async function refreshPrivateData() {
  appState.loading = true;
  renderApp();
  try {
    const meRes = await api('/me');
    appState.user = meRes.user;

    const learnersRes = await api('/learners');
    appState.learners = learnersRes.learners || [];
    appState.overview = learnersRes.overview || { male: {}, female: {}, general: {} };

    if (appState.user.role !== 'reader') {
      const usersRes = await api(`/users${appState.user.role === 'supervisor' ? '?role=reader' : ''}`);
      appState.users = usersRes.users || [];
      appState.readers = appState.users.filter((u) => u.role === 'reader');
    } else {
      appState.users = [];
      appState.readers = [];
    }
  } catch (error) {
    setToken('');
    appState.user = null;
    appState.learners = [];
    appState.overview = null;
    flash(error.message);
  } finally {
    appState.loading = false;
    renderApp();
  }
}

function renderApp() {
  const root = $('#app-page');
  if (!root) return;

  if (!appState.token || !appState.user) {
    root.innerHTML = loginView();
    bindAuthForms();
    return;
  }

  if (appState.loading) {
    root.innerHTML = pageShell(appState.user, `<div class="grid gap-5 lg:grid-cols-3">${skeletonCards(6)}</div>`);
    bindCommonActions();
    return;
  }

  if (appState.user.role === 'admin') root.innerHTML = adminDashboard();
  if (appState.user.role === 'supervisor') root.innerHTML = supervisorDashboard();
  if (appState.user.role === 'reader') root.innerHTML = readerDashboard();

  bindCommonActions();
  bindRoleActions();
}

function bindCommonActions() {
  $('#logout-btn')?.addEventListener('click', () => {
    setToken('');
    appState.user = null;
    appState.learners = [];
    appState.overview = null;
    renderApp();
  });
}

function bindAuthForms() {
  $('#login-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    try {
      const data = await api('/login', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(formData.entries())),
      });
      setToken(data.token);
      appState.user = data.user;
      flash('تم تسجيل الدخول بنجاح.');
      refreshPrivateData();
    } catch (error) {
      flash(error.message);
    }
  });

  $('#bootstrap-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    try {
      const data = await api('/bootstrap', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(formData.entries())),
      });
      setToken(data.token);
      appState.user = data.user;
      flash('تمت التهيئة الأولى بنجاح.');
      refreshPrivateData();
    } catch (error) {
      flash(error.message);
    }
  });
}

function bindRoleActions() {
  if (!appState.user) return;

  if (appState.user.role === 'admin') {
    $('#create-user-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(event.currentTarget);
      try {
        await api('/users', {
          method: 'POST',
          body: JSON.stringify(Object.fromEntries(formData.entries())),
        });
        event.currentTarget.reset();
        flash('تم إنشاء المستخدم بنجاح.');
        refreshPrivateData();
      } catch (error) {
        flash(error.message);
      }
    });
  }

  if (appState.user.role === 'supervisor') {
    $('#create-learner-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(event.currentTarget);
      const payload = Object.fromEntries(formData.entries());
      payload.is_graduated = formData.get('is_graduated') === 'on';
      try {
        await api('/learners', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        event.currentTarget.reset();
        flash('تمت إضافة السجل بنجاح.');
        refreshPrivateData();
      } catch (error) {
        flash(error.message);
      }
    });

    document.querySelectorAll('[data-delete-learner]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (!confirm('سيتم حذف السجل نهائيًا. هل تريد المتابعة؟')) return;
        try {
          await api(`/learners/${button.dataset.deleteLearner}`, { method: 'DELETE' });
          flash('تم الحذف النهائي بنجاح.');
          refreshPrivateData();
        } catch (error) {
          flash(error.message);
        }
      });
    });

    document.querySelectorAll('[data-save-attendance]').forEach((button) => {
      button.addEventListener('click', async () => {
        const learnerId = button.dataset.saveAttendance;
        const rows = [...document.querySelectorAll(`[data-attendance-row="${learnerId}"]`)].map((row) => {
          const inputs = row.querySelectorAll('input');
          const record = { day_number: Number(inputs[0].dataset.day) };
          inputs.forEach((input) => {
            record[input.dataset.key] = input.checked;
          });
          return record;
        });
        try {
          await api('/attendance/upsert', {
            method: 'POST',
            body: JSON.stringify({ learner_id: learnerId, records: rows }),
          });
          flash('تم حفظ التسجيل اليومي.');
          refreshPrivateData();
        } catch (error) {
          flash(error.message);
        }
      });
    });

    document.querySelectorAll('[data-save-tasks]').forEach((button) => {
      button.addEventListener('click', async () => {
        const learnerId = button.dataset.saveTasks;
        const tasks = [...document.querySelectorAll(`[data-tasks-grid="${learnerId}"] input`)].map((input) => ({
          task_number: Number(input.dataset.task),
          completed: input.checked,
        }));
        try {
          await api('/tasks/upsert', {
            method: 'POST',
            body: JSON.stringify({ learner_id: learnerId, tasks }),
          });
          flash('تم حفظ المهام الأدائية.');
          refreshPrivateData();
        } catch (error) {
          flash(error.message);
        }
      });
    });

    document.querySelectorAll('[data-final-exam-form]').forEach((form) => {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
          await api('/final-exam/upsert', {
            method: 'POST',
            body: JSON.stringify({
              learner_id: form.dataset.finalExamForm,
              score: Number(new FormData(form).get('score')),
            }),
          });
          flash('تم حفظ درجة الاختبار النهائي.');
          refreshPrivateData();
        } catch (error) {
          flash(error.message);
        }
      });
    });
  }

  if (appState.user.role === 'reader') {
    document.querySelectorAll('[data-toggle-part]').forEach((button) => {
      button.addEventListener('click', async () => {
        const learnerId = button.dataset.togglePart;
        const partNumber = Number(button.dataset.part);
        const completed = button.dataset.completed !== '1';
        try {
          await api('/recitations/toggle', {
            method: 'POST',
            body: JSON.stringify({ learner_id: learnerId, part_number: partNumber, completed }),
          });
          flash('تم تحديث الجزء.');
          refreshPrivateData();
        } catch (error) {
          flash(error.message);
        }
      });
    });
  }
}

function initPublicPage() {
  $('#refresh-public')?.addEventListener('click', loadPublicOverview);
  loadPublicOverview();
}

function initAppPage() {
  if (appState.token) {
    refreshPrivateData();
  } else {
    renderApp();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  if ($('#public-page')) initPublicPage();
  if ($('#app-page')) initAppPage();
});
