const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const state = { user: null, skills: [] };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const token = () => localStorage.getItem('sm_token');

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token()) headers.Authorization = 'Bearer ' + token();
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token()) logout();
    throw new Error(data.error || 'Ошибка сервера');
  }
  return data;
}

function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.className = ''; }, 3200);
}
const fail = (e) => toast(e.message, true);

const dots = (n) => `<span class="dots" role="img" aria-label="уровень ${n} из 5">${
  [1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</span>`;
const chip = (name, lvl) => `<span class="chip">${esc(name)} ${dots(lvl)}</span>`;

function logout() {
  localStorage.removeItem('sm_token');
  state.user = null;
  if (location.hash === '#/welcome') route(); else location.hash = '#/welcome';
}

const LOGO = '<svg width="22" height="28" viewBox="0 0 22 28" fill="none" stroke="#175C48" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M17 5.5C15.5 3.5 13 2.5 10.5 2.5 6.5 2.5 4 4.6 4 7.5c0 6 13 4 13 11 0 3.2-2.8 5.5-6.5 5.5-3 0-5.5-1.3-7-3.5"/></svg>';

function renderNav() {
  const u = state.user;
  const logo = `<a class="brand" href="#/">${LOGO}<span>SkillMatch</span></a>`;
  if (!u) {
    $('#nav').innerHTML = `<div class="nav-in">${logo}
      <nav><a href="#/welcome" data-scroll="how">Как это работает</a><a href="#/welcome" data-scroll="example">Пример команды</a></nav>
      <div class="nav-right"><a class="nav-login" href="#/login">Войти</a><a class="btn primary" href="#/register">Создать аккаунт</a></div></div>`;
    $('#nav').querySelectorAll('[data-scroll]').forEach((l) => {
      l.onclick = (e) => {
        e.preventDefault();
        const go = () => { const el = document.getElementById(l.dataset.scroll); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
        if (location.hash === '#/welcome') go(); else { location.hash = '#/welcome'; setTimeout(go, 200); }
      };
    });
    return;
  }
  $('#nav').innerHTML = `<div class="nav-in">${logo}
    <nav><a href="#/">Проекты</a><a href="#/profile">Мой профиль</a>${u.role === 'admin' ? '<a href="#/admin">Студенты</a>' : ''}</nav>
    <div class="nav-right"><span class="who-name">${esc(u.name)}</span><button class="link" id="logout">Выйти</button></div></div>`;
  $('#logout').onclick = logout;
}

/* ---------- Skill picker (используется в профиле и в форме проекта) ---------- */
function skillPicker(sel = {}) {
  return `<div class="picker">${state.skills.map((s) => {
    const on = sel[s.id] != null;
    return `<label class="pick ${on ? 'on' : ''}"><input type="checkbox" data-skill="${s.id}" ${on ? 'checked' : ''}>
      <span>${esc(s.name)}</span>
      <select aria-label="Уровень: ${esc(s.name)}" ${on ? '' : 'disabled'}>${[1, 2, 3, 4, 5].map((l) =>
    `<option value="${l}" ${(sel[s.id] || 3) === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
  }).join('')}</div>`;
}
function bindPicker(root) {
  root.querySelectorAll('.pick').forEach((l) => {
    const cb = $('input', l);
    const se = $('select', l);
    cb.addEventListener('change', () => { se.disabled = !cb.checked; l.classList.toggle('on', cb.checked); });
  });
}
const readPicker = (root) => [...root.querySelectorAll('.pick')]
  .filter((l) => $('input', l).checked)
  .map((l) => ({ skill_id: +$('input', l).dataset.skill, level: +$('select', l).value }));

/* ---------- Router ---------- */
async function route() {
  const h = location.hash.slice(1) || '/';
  renderNav();
  const isAuthPage = h === '/login' || h === '/register';
  const isPublic = isAuthPage || h === '/welcome';
  if (!state.user && !isPublic) { location.hash = '#/welcome'; return; }
  if (state.user && isPublic) { location.hash = '#/'; return; }
  window.scrollTo(0, 0);
  try {
    if (h === '/welcome') return welcomeView();
    if (isAuthPage) return authView(h === '/register');
    if (h === '/') return await projectsView();
    if (h === '/profile') return await profileView();
    if (h === '/admin') return await adminView();
    const m = h.match(/^\/project\/(\d+)$/);
    if (m) return await projectView(+m[1]);
    app.innerHTML = '<p class="empty">Страница не найдена. <a href="#/">К проектам</a></p>';
  } catch (e) {
    app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}
window.addEventListener('hashchange', route);

/* ---------- Auth ---------- */
function finishAuth(r, hash) {
  localStorage.setItem('sm_token', r.token);
  state.user = r.user;
  location.hash = hash;
}

function authView(reg) {
  app.innerHTML = `<section class="auth">
    <p class="eyebrow">${reg ? 'Начнём' : 'Рады видеть вас снова'}</p>
    <h1>${reg ? 'Создать аккаунт SkillMatch' : 'Войти в SkillMatch'}</h1>
    <p class="muted">${reg ? 'Добавьте навыки в профиль, и система будет подбирать вас в команды.' : 'Введите данные своего аккаунта.'}</p>
    <form id="f" class="stack">
      ${reg ? '<label>Имя и фамилия<input name="name" required minlength="2" maxlength="80" placeholder="Айдар Нургалиев"></label>' : ''}
      <label>Email<input name="email" type="email" required placeholder="you@example.com"></label>
      <label>Пароль<input name="password" type="password" required minlength="6" placeholder="Не менее 6 символов"></label>
      ${reg ? '' : `<select id="demo" class="demo" aria-label="Демо-аккаунт">
        <option value="">Войти в демо-аккаунт</option>
        <option value="aidar@demo.kz|student123">Студент: Айдар Нургалиев</option>
        <option value="admin@skillmatch.kz|admin123">Администратор</option></select>`}
      <p class="error" id="err"></p>
      <button class="btn primary block">${reg ? 'Создать аккаунт' : 'Войти'}</button>
    </form>
    <p class="muted center">${reg ? 'Уже есть аккаунт? <a class="ul" href="#/login">Войти</a>'
    : 'Нет аккаунта? <a class="ul" href="#/register">Создать аккаунт</a>'}</p></section>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const body = Object.fromEntries(new FormData(e.target));
      finishAuth(await api(reg ? '/auth/register' : '/auth/login', { method: 'POST', body }), reg ? '#/profile' : '#/');
    } catch (er) { $('#err').textContent = er.message; }
  };
  const demo = $('#demo');
  if (demo) demo.onchange = async () => {
    if (!demo.value) return;
    const [email, password] = demo.value.split('|');
    try { finishAuth(await api('/auth/login', { method: 'POST', body: { email, password } }), '#/'); } catch (er) { $('#err').textContent = er.message; }
  };
}

/* ---------- Landing ---------- */
const bars = (n, total = 5) => `<span class="bars" role="img" aria-label="уровень ${n} из ${total}">${
  Array.from({ length: total }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`;

const EXAMPLE = [
  { skill: 'JavaScript', level: 5, goal: 4, who: 'Айдар Нургалиев', role: 'Бэкенд и интерфейс' },
  { skill: 'SQL', level: 3, goal: 3, who: 'Айдар Нургалиев', role: 'Бэкенд и интерфейс' },
  { skill: 'UI/UX дизайн', level: 5, goal: 4, who: 'Алия Сериккызы', role: 'Дизайн интерфейсов' },
  { skill: 'Управление проектами', level: 5, goal: 3, who: 'Мадина Бекова', role: 'Организация и выступления' },
];

function welcomeView() {
  app.innerHTML = `<section class="hero">
    <div class="hero-text">
      <h1>Кто в команде закроет нужные <span class="u">навыки?<svg viewBox="0 0 320 14" preserveAspectRatio="none" aria-hidden="true"><path d="M2 9 C 40 2, 80 12, 120 6 S 200 3, 240 8 S 300 6, 318 4" fill="none" stroke="#C0654A" stroke-width="3" stroke-linecap="round"/></svg></span></h1>
      <p class="lead">Студенты добавляют навыки в профиль, проект описывает нужные компетенции. SkillMatch подбирает участников и показывает на радаре, какие требования закрыты, а чего команде не хватает.</p>
      <div class="row"><a class="btn primary lg" href="#/register">Создать аккаунт</a><a class="btn lg" href="#/login">Войти в демо-аккаунт <span aria-hidden="true">→</span></a></div>
      <p class="small muted">Демо-аккаунт можно выбрать на странице входа</p>
    </div>
    <div class="hero-card" id="example"><div class="stack-bg"></div>
      <article class="ex-card">
        <header class="ex-head"><div class="avatar" aria-hidden="true">PS</div>
          <div><p class="small muted">Пример команды · 4 человека</p><h3>Платформа для веб-стартапа</h3></div></header>
        <div class="tabs" role="tablist">${EXAMPLE.map((s, i) => `<button role="tab" class="tab ${i ? '' : 'on'}" data-i="${i}">${esc(s.skill)}</button>`).join('')}</div>
        <div id="panel"></div>
        <footer class="ex-foot"><span><strong>100%</strong> требований закрыто</span><a class="ul" href="#/login">Открыть демо <span aria-hidden="true">→</span></a></footer>
      </article></div>
  </section>
  <section id="how" class="how"><h2>Как это работает</h2><div class="steps">
    <div class="step"><span class="num">1</span><h3>Профиль навыков</h3><p class="muted">Студент отмечает навыки и уровень от 1 до 5 и добавляет интересы.</p></div>
    <div class="step"><span class="num">2</span><h3>Проект и требования</h3><p class="muted">Автор описывает проект, выбирает нужные компетенции и размер команды.</p></div>
    <div class="step"><span class="num">3</span><h3>Команда и радар</h3><p class="muted">Алгоритм подбирает участников, радар показывает покрытие требований.</p></div>
  </div></section>`;
  const panel = $('#panel');
  const show = (i) => {
    const s = EXAMPLE[i];
    panel.innerHTML = `<div class="lvl">${bars(s.level)}<span class="small muted">Уровень команды ${s.level} из 5 · цель проекта ${s.goal} из 5</span></div>
      <p class="q">Кто закрывает этот навык?</p>
      <div class="answer"><strong>${esc(s.who)}</strong><br>${esc(s.role)}. Требование выполнено.</div>`;
    app.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', +t.dataset.i === i));
  };
  app.querySelectorAll('.tab').forEach((t) => { t.onclick = () => show(+t.dataset.i); });
  show(0);
}

/* ---------- Projects list ---------- */
const initials = (n) => String(n).split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

const card = (p) => `<a class="card" href="#/project/${p.id}">
  <div class="card-top"><h3>${esc(p.title)}</h3>
    <span class="status ${p.status}">${p.status === 'formed' ? 'Команда собрана' : 'Набор открыт'}</span></div>
  <p class="muted">${esc(p.description.slice(0, 110))}${p.description.length > 110 ? '…' : ''}</p>
  <div class="chips">${p.skills.map((s) => chip(s.name, s.required_level)).join('')}</div>
  <div class="card-foot">
    ${p.team.length ? `<div class="avatars">${p.team.slice(0, 4).map((m) => `<span class="av" title="${esc(m.name)}">${esc(initials(m.name))}</span>`).join('')}</div>
      <div class="cov"><div class="cov-bar"><i style="width:${p.coverage}%"></i></div><span>${p.coverage}%</span></div>`
    : `<span class="meta">До ${p.team_size} человек</span><span class="go">Подобрать команду →</span>`}
  </div>
  <p class="meta">Автор: ${esc(p.owner_name)}</p></a>`;

const EMPTY_SVG = '<svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden="true"><circle cx="32" cy="32" r="30" fill="#E7EFE9"/><path d="M20 40l8-10 7 6 9-14" stroke="#175C48" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="20" cy="40" r="2.5" fill="#C0654A"/><circle cx="44" cy="22" r="2.5" fill="#C0654A"/></svg>';

async function projectsView() {
  const first = String(state.user.name).split(' ')[0];
  const stats = await api('/stats');
  app.innerHTML = `<div class="head"><div><h1>Здравствуйте, ${esc(first)}</h1>
      <p class="muted sub">Выберите проект или добавьте свой, а система подберёт команду по навыкам.</p></div>
      <button class="btn primary lg" id="new">Добавить проект</button></div>
    <div class="stats">
      <div class="stat"><strong>${stats.students}</strong><span>студентов</span></div>
      <div class="stat"><strong>${stats.projects}</strong><span>проектов</span></div>
      <div class="stat"><strong>${stats.teams}</strong><span>команд собрано</span></div>
      <div class="stat"><strong>${stats.skills}</strong><span>навыков в каталоге</span></div>
    </div>
    <div class="filters">
      <input id="q" type="search" placeholder="Поиск по названию и описанию" aria-label="Поиск">
      <select id="fs" aria-label="Фильтр по навыку"><option value="">Любой навык</option>${
  state.skills.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
      <select id="st" aria-label="Фильтр по статусу"><option value="">Все проекты</option>
        <option value="open">Набор открыт</option><option value="formed">Команда собрана</option></select>
    </div><div id="list" class="grid"></div>`;
  const load = async () => {
    const qs = new URLSearchParams({ q: $('#q').value, skill: $('#fs').value, status: $('#st').value });
    const { projects } = await api('/projects?' + qs);
    $('#list').innerHTML = projects.length ? projects.map(card).join('')
      : `<div class="empty-state">${EMPTY_SVG}<h3>Здесь пока ничего нет</h3>
         <p class="muted">Ничего не найдено. Измените фильтры или добавьте проект и укажите нужные компетенции.</p>
         <button class="btn primary" id="new2">Добавить проект</button></div>`;
    const n2 = $('#new2');
    if (n2) n2.onclick = () => projectForm(null, (p) => { location.hash = '#/project/' + p.id; });
  };
  const reload = () => load().catch(fail);
  let t;
  $('#q').oninput = () => { clearTimeout(t); t = setTimeout(reload, 250); };
  $('#fs').onchange = reload;
  $('#st').onchange = reload;
  $('#new').onclick = () => projectForm(null, (p) => { location.hash = '#/project/' + p.id; });
  await load();
}

function projectForm(p, done) {
  const sel = {};
  (p ? p.skills : []).forEach((s) => { sel[s.skill_id] = s.required_level; });
  const d = document.createElement('dialog');
  d.innerHTML = `<form class="stack" id="pf">
    <h2>${p ? 'Изменить проект' : 'Новый проект'}</h2>
    <label>Название<input name="title" required minlength="3" maxlength="120" value="${esc(p ? p.title : '')}"></label>
    <label>Описание<textarea name="description" rows="3" maxlength="1000">${esc(p ? p.description : '')}</textarea></label>
    <label>Размер команды<input name="team_size" type="number" min="2" max="10" value="${p ? p.team_size : 4}"></label>
    <fieldset><legend>Нужные компетенции и уровень от 1 до 5</legend>${skillPicker(sel)}</fieldset>
    ${p ? '<p class="muted">После сохранения собранная команда сбросится: подберите её заново.</p>' : ''}
    <p class="error" id="pe"></p>
    <div class="row"><button type="button" class="btn" id="cancel">Отмена</button><button class="btn primary">Сохранить</button></div></form>`;
  document.body.appendChild(d);
  d.showModal();
  bindPicker(d);
  d.addEventListener('close', () => d.remove());
  $('#cancel', d).onclick = () => d.close();
  $('#pf', d).onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const skills = readPicker(d);
    if (!skills.length) { $('#pe', d).textContent = 'Выберите хотя бы одну компетенцию'; return; }
    try {
      const body = { title: f.title, description: f.description, team_size: +f.team_size, skills };
      const r = p ? await api('/projects/' + p.id, { method: 'PUT', body }) : await api('/projects', { method: 'POST', body });
      d.close();
      toast('Проект сохранён');
      done(r.project);
    } catch (er) { $('#pe', d).textContent = er.message; }
  };
}

/* ---------- Project details, matching, radar ---------- */
async function projectView(id) {
  const { project: p } = await api('/projects/' + id);
  const can = state.user.role === 'admin' || p.owner_id === state.user.id;
  const members = `<ul class="members">${p.team.map((m) => `<li>
      <div><strong>${esc(m.name)}</strong> <span class="muted">вклад ${m.contribution}%</span></div>
      <div class="chips">${m.skills.map((s) => chip(s.name, s.level)).join('')}</div>
      ${can ? `<button class="btn small danger" data-rm="${m.id}">Убрать из команды</button>` : ''}</li>`).join('')}</ul>`;
  app.innerHTML = `<a class="back" href="#/">К проектам</a>
    <div class="head"><div><h1>${esc(p.title)}</h1>
      <p class="muted">Автор: ${esc(p.owner_name)}. Команда до ${p.team_size} человек.</p></div>
      ${can ? '<div class="row"><button class="btn" id="edit">Изменить</button><button class="btn danger" id="del">Удалить</button></div>' : ''}</div>
    <p>${p.description ? esc(p.description) : '<span class="muted">Описание не добавлено.</span>'}</p>
    <h2>Нужные компетенции</h2>
    <div class="chips">${p.skills.map((s) => chip(s.name, s.required_level)).join('')}</div>
    <div class="head"><h2>Команда</h2>${can ? `<div class="row">
      <button class="btn primary" id="match">${p.team.length ? 'Подобрать заново' : 'Подобрать команду'}</button>
      ${p.team.length ? '<button class="btn" id="reset">Расформировать</button>' : ''}</div>` : ''}</div>
    ${p.team.length ? `<div class="split"><div>${members}</div>
      <div class="radar-card"><div class="cover"><strong>${p.coverage}%</strong>требований закрыто командой</div>
      <canvas id="radar" aria-label="Карта компетенций команды"></canvas></div></div>`
    : `<p class="empty">Команда ещё не собрана.${can ? ' Нажмите «Подобрать команду»: система выберет студентов, чьи навыки лучше всего закрывают требования проекта.' : ''}</p>`}`;

  if (p.team.length && typeof Chart === 'undefined') {
    $('#radar').replaceWith(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Не удалось загрузить библиотеку графиков. Проверьте интернет и обновите страницу.' }));
  } else if (p.team.length) {
    new Chart($('#radar'), {
      type: 'radar',
      data: {
        labels: p.radar.map((r) => r.name),
        datasets: [
          { label: 'Требуется', data: p.radar.map((r) => r.required), borderColor: '#C0654A', backgroundColor: 'transparent', borderDash: [6, 4], pointRadius: 3 },
          { label: 'Команда', data: p.radar.map((r) => r.team), borderColor: '#175C48', backgroundColor: 'rgba(23,92,72,.2)', pointRadius: 3 },
        ],
      },
      options: {
        scales: { r: { min: 0, max: 5, ticks: { stepSize: 1, backdropColor: 'transparent' } } },
        plugins: { legend: { position: 'bottom' } },
      },
    });
  }
  if (!can) return;
  app.querySelectorAll('[data-rm]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Убрать студента из команды?')) return;
      try {
        await api(`/projects/${id}/team/${b.dataset.rm}`, { method: 'DELETE' });
        toast('Студент убран из команды');
        await projectView(id);
      } catch (e) { fail(e); }
    };
  });
  $('#edit').onclick = () => projectForm(p, () => projectView(id).catch(fail));
  $('#del').onclick = async () => {
    if (!confirm('Удалить проект «' + p.title + '»?')) return;
    try { await api('/projects/' + id, { method: 'DELETE' }); toast('Проект удалён'); location.hash = '#/'; } catch (e) { fail(e); }
  };
  $('#match').onclick = async () => {
    try { await api(`/projects/${id}/match`, { method: 'POST' }); toast('Команда сформирована'); await projectView(id); } catch (e) { fail(e); }
  };
  const reset = $('#reset');
  if (reset) reset.onclick = async () => {
    try { await api(`/projects/${id}/team`, { method: 'DELETE' }); toast('Команда расформирована'); await projectView(id); } catch (e) { fail(e); }
  };
}

/* ---------- Profile ---------- */
async function profileView() {
  const { profile, skills } = await api('/profile');
  const sel = {};
  skills.forEach((s) => { sel[s.skill_id] = s.level; });
  app.innerHTML = `<h1>Мой профиль</h1><p class="muted">${esc(profile.email)}</p>
    <form id="pf" class="stack" style="margin-top:1rem">
      <label>Имя и фамилия<input name="name" required minlength="2" maxlength="80" value="${esc(profile.name)}"></label>
      <label>Интересы<textarea name="interests" rows="2" maxlength="300" placeholder="Например: веб, данные, дизайн">${esc(profile.interests)}</textarea></label>
      <fieldset><legend>Мои навыки и уровень от 1 до 5</legend>${skillPicker(sel)}</fieldset>
      <p class="error" id="pe"></p>
      <button class="btn primary" style="justify-self:start">Сохранить профиль</button>
    </form>
    <form id="sf" class="row" style="margin-top:1.2rem;align-items:end">
      <label style="flex:1;min-width:200px">Нет нужного навыка? Добавьте свой<input name="name" maxlength="40" required></label>
      <button class="btn">Добавить навык</button></form>`;
  bindPicker(app);
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      await api('/profile', { method: 'PUT', body: { name: f.name, interests: f.interests, skills: readPicker($('#pf')) } });
      state.user.name = f.name;
      renderNav();
      toast('Профиль сохранён');
    } catch (er) { $('#pe').textContent = er.message; }
  };
  $('#sf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/skills', { method: 'POST', body: { name: new FormData(e.target).get('name') } });
      state.skills = (await api('/skills')).skills;
      toast('Навык добавлен');
      await profileView();
    } catch (er) { fail(er); }
  };
}

/* ---------- Admin ---------- */
async function adminView() {
  if (state.user.role !== 'admin') { app.innerHTML = '<p class="error">Доступ только для администратора</p>'; return; }
  const { users } = await api('/admin/users');
  app.innerHTML = `<h1>Пользователи</h1><div class="scroll" style="margin-top:1rem"><table>
    <tr><th>Имя</th><th>Email</th><th>Роль</th><th>Навыков</th><th>Команд</th><th></th></tr>
    ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td>
      <td>${u.role === 'admin' ? 'Администратор' : 'Студент'}</td><td>${u.skills_count}</td><td>${u.teams_count}</td>
      <td>${u.id === state.user.id ? '' : `<button class="btn danger" data-del="${u.id}">Удалить</button>`}</td></tr>`).join('')}
    </table></div>`;
  app.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Удалить пользователя?')) return;
      try { await api('/admin/users/' + b.dataset.del, { method: 'DELETE' }); toast('Пользователь удалён'); await adminView(); } catch (e) { fail(e); }
    };
  });
}

/* ---------- Start ---------- */
(async function init() {
  try { state.skills = (await api('/skills')).skills; } catch (e) { /* без навыков приложение не нужно ломать */ }
  if (token()) {
    try { state.user = (await api('/auth/me')).user; } catch (e) { /* токен недействителен */ }
  }
  route();
})();
