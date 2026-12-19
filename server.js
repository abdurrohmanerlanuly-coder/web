const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

/* ---------- Мини-инфраструктура без внешних пакетов ---------- */
// Пароли: scrypt (встроенный crypto)
const bcrypt = {
  hashSync(pw) {
    const salt = crypto.randomBytes(16).toString('hex');
    return salt + ':' + crypto.scryptSync(String(pw), salt, 64).toString('hex');
  },
  compareSync(pw, stored) {
    const [salt, hash] = String(stored).split(':');
    if (!salt || !hash) return false;
    const a = crypto.scryptSync(String(pw), salt, 64);
    const b = Buffer.from(hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  },
};

// Токены: JWT (HS256), срок жизни 7 дней
const b64 = (v) => Buffer.from(v).toString('base64url');
const jwt = {
  sign(payload, secret) {
    const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 7 * 86400 }));
    const sig = crypto.createHmac('sha256', secret).update(h + '.' + body).digest('base64url');
    return `${h}.${body}.${sig}`;
  },
  verify(token, secret) {
    const [h, body, sig] = String(token).split('.');
    if (!h || !body || !sig) throw new Error('bad token');
    const expected = crypto.createHmac('sha256', secret).update(h + '.' + body).digest();
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new Error('bad signature');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!payload.exp || payload.exp < Date.now() / 1000) throw new Error('expired');
    return payload;
  },
};

// Роутер в стиле Express: app.get('/api/x/:id', middleware, handler)
const routes = [];
const app = {};
for (const method of ['get', 'post', 'put', 'delete']) {
  app[method] = (p, ...handlers) => {
    const keys = [];
    const re = new RegExp('^' + p.replace(/:([a-zA-Z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    routes.push({ method: method.toUpperCase(), re, keys, handlers });
  };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const PUBLIC_DIR = path.join(__dirname, 'public');

const server = http.createServer((req, res) => {
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (obj) => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); };
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > 100000) { res.status(413).json({ error: 'Слишком большой запрос' }); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    try {
      const url = new URL(req.url, 'http://localhost');
      req.query = Object.fromEntries(url.searchParams);
      req.body = {};
      if (chunks.length) {
        try { req.body = JSON.parse(Buffer.concat(chunks).toString('utf8')) || {}; } catch { return res.status(400).json({ error: 'Некорректный JSON' }); }
      }
      const pathname = url.pathname;
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = pathname.match(r.re);
        if (!m) continue;
        req.params = {};
        r.keys.forEach((k, i) => { req.params[k] = decodeURIComponent(m[i + 1]); });
        let i = 0;
        const next = () => { const h = r.handlers[i++]; if (h) h(req, res, next); };
        return next();
      }
      if (pathname.startsWith('/api')) return res.status(404).json({ error: 'Маршрут не найден' });
      if (req.method !== 'GET') return res.status(405).json({ error: 'Метод не поддерживается' });
      const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
      const file = path.join(PUBLIC_DIR, rel);
      if (!file.startsWith(PUBLIC_DIR + path.sep)) return res.status(403).end('Forbidden');
      fs.readFile(file, (err, data) => {
        if (err) return res.status(404).end('Not found');
        res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
        res.end(data);
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Ошибка сервера' });
    }
  });
});

const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const raw = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, 'skillmatch.db'));
const db = {
  exec: (sql) => raw.exec(sql),
  prepare: (sql) => raw.prepare(sql),
  pragma: (sql) => raw.exec('PRAGMA ' + sql),
  transaction: (fn) => (...args) => {
    raw.exec('BEGIN');
    try { const r = fn(...args); raw.exec('COMMIT'); return r; } catch (e) { raw.exec('ROLLBACK'); throw e; }
  },
};
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK(role IN ('student','admin')),
  interests TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS skills(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS user_skills(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 5),
  PRIMARY KEY(user_id, skill_id)
);
CREATE TABLE IF NOT EXISTS projects(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  team_size INTEGER NOT NULL DEFAULT 4 CHECK(team_size BETWEEN 2 AND 10),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS project_skills(
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  required_level INTEGER NOT NULL CHECK(required_level BETWEEN 1 AND 5),
  PRIMARY KEY(project_id, skill_id)
);
CREATE TABLE IF NOT EXISTS team_members(
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contribution REAL NOT NULL DEFAULT 0,
  PRIMARY KEY(project_id, user_id)
);
`);

/* ---------- Seed data ---------- */
const SKILLS = ['JavaScript', 'Python', 'Node.js', 'HTML/CSS', 'React', 'SQL', 'UI/UX дизайн',
  'Анализ данных', 'Машинное обучение', 'DevOps', 'Управление проектами', 'Публичные выступления',
  'Техническое письмо', 'Мобильная разработка', 'Тестирование', 'Кибербезопасность'];
if (!db.prepare('SELECT 1 FROM skills LIMIT 1').get()) {
  const ins = db.prepare('INSERT INTO skills(name) VALUES (?)');
  SKILLS.forEach((n) => ins.run(n));
}
if (!db.prepare("SELECT 1 FROM users WHERE role='admin'").get()) {
  db.prepare('INSERT INTO users(name,email,password_hash,role) VALUES (?,?,?,?)')
    .run('Администратор', 'admin@skillmatch.kz', bcrypt.hashSync('admin123', 10), 'admin');
}
if (!db.prepare("SELECT 1 FROM users WHERE role='student'").get()) {
  const demo = [
    ['Айдар Нургалиев', 'aidar@demo.kz', 'веб, стартапы', { 'JavaScript': 5, 'Node.js': 4, 'SQL': 3 }],
    ['Алия Сериккызы', 'aliya@demo.kz', 'дизайн, интерфейсы', { 'UI/UX дизайн': 5, 'HTML/CSS': 4, 'React': 2 }],
    ['Данияр Ахметов', 'daniyar@demo.kz', 'данные, ИИ', { 'Python': 5, 'Анализ данных': 4, 'Машинное обучение': 4 }],
    ['Мадина Бекова', 'madina@demo.kz', 'организация, выступления', { 'Управление проектами': 5, 'Публичные выступления': 4, 'Техническое письмо': 3 }],
    ['Тимур Жаксылыков', 'timur@demo.kz', 'инфраструктура', { 'DevOps': 5, 'Node.js': 3, 'Кибербезопасность': 3 }],
    ['Аружан Касымова', 'aruzhan@demo.kz', 'фронтенд', { 'React': 5, 'JavaScript': 4, 'HTML/CSS': 5, 'Тестирование': 3 }],
    ['Ерлан Садыков', 'erlan@demo.kz', 'мобильные приложения', { 'Мобильная разработка': 5, 'JavaScript': 3, 'UI/UX дизайн': 3 }],
    ['Сабина Омарова', 'sabina@demo.kz', 'качество, документация', { 'Тестирование': 5, 'Техническое письмо': 4, 'SQL': 4, 'Python': 2 }],
  ];
  const insU = db.prepare('INSERT INTO users(name,email,password_hash,interests) VALUES (?,?,?,?)');
  const insS = db.prepare('INSERT INTO user_skills(user_id,skill_id,level) VALUES (?,?,?)');
  const sid = db.prepare('SELECT id FROM skills WHERE name=?');
  const hash = bcrypt.hashSync('student123', 10);
  db.transaction(() => {
    for (const [name, email, interests, skills] of demo) {
      const id = insU.run(name, email, hash, interests).lastInsertRowid;
      for (const [sn, lv] of Object.entries(skills)) insS.run(id, sid.get(sn).id, lv);
    }
  })();
}

/* ---------- Helpers ---------- */
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const skillExists = db.prepare('SELECT 1 FROM skills WHERE id=?');

function normItems(items) {
  if (!Array.isArray(items)) return [];
  const map = new Map();
  for (const it of items) {
    const skill_id = Number(it && it.skill_id);
    const level = Number(it && it.level);
    if (Number.isInteger(skill_id) && Number.isInteger(level) && level >= 1 && level <= 5 && skillExists.get(skill_id)) {
      map.set(skill_id, level);
    }
  }
  return [...map].map(([skill_id, level]) => ({ skill_id, level }));
}

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role };
}

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Войдите в систему' });
  try {
    const { id } = jwt.verify(token, SECRET);
    const user = db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(id);
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Сессия истекла, войдите снова' });
  }
}
const adminOnly = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Доступ только для администратора' });

function getProject(id) {
  const p = db.prepare(
    'SELECT p.*, u.name AS owner_name FROM projects p JOIN users u ON u.id=p.owner_id WHERE p.id=?').get(id);
  if (!p) return null;
  p.skills = db.prepare(
    'SELECT ps.skill_id, s.name, ps.required_level FROM project_skills ps JOIN skills s ON s.id=ps.skill_id WHERE ps.project_id=? ORDER BY s.name').all(id);
  const members = db.prepare(
    'SELECT u.id, u.name, tm.contribution FROM team_members tm JOIN users u ON u.id=tm.user_id WHERE tm.project_id=? ORDER BY tm.contribution DESC').all(id);
  const lvl = db.prepare('SELECT level FROM user_skills WHERE user_id=? AND skill_id=?');
  for (const m of members) {
    m.skills = p.skills
      .map((s) => ({ name: s.name, level: (lvl.get(m.id, s.skill_id) || {}).level || 0 }))
      .filter((s) => s.level > 0);
  }
  p.team = members;
  p.status = members.length ? 'formed' : 'open';
  p.radar = p.skills.map((s) => ({
    name: s.name,
    required: s.required_level,
    team: Math.max(0, ...members.map((m) => (m.skills.find((x) => x.name === s.name) || {}).level || 0)),
  }));
  const need = p.radar.reduce((a, r) => a + r.required, 0);
  const got = p.radar.reduce((a, r) => a + Math.min(r.team, r.required), 0);
  p.coverage = need ? Math.round((got / need) * 100) : 0;
  return p;
}

const canEdit = (user, p) => user.role === 'admin' || p.owner_id === user.id;

/* ---------- Matching algorithm ---------- */
const words = (t) => new Set(String(t).toLowerCase().split(/[^a-zа-яё0-9]+/i).filter((w) => w.length > 2));

function runMatching(projectId) {
  const p = getProject(projectId);
  const req = p.skills;
  const busy = new Set(
    db.prepare('SELECT DISTINCT user_id FROM team_members WHERE project_id<>?').all(projectId).map((r) => r.user_id));
  const levelsStmt = db.prepare('SELECT skill_id, level FROM user_skills WHERE user_id=?');
  let pool = db.prepare("SELECT id, name, interests FROM users WHERE role='student'").all()
    .filter((s) => !busy.has(s.id))
    .map((s) => ({
      ...s,
      levels: Object.fromEntries(levelsStmt.all(s.id).map((r) => [r.skill_id, r.level])),
      interestWords: words(s.interests),
    }));
  const projectWords = words(p.title + ' ' + p.description);
  const cover = Object.fromEntries(req.map((r) => [r.skill_id, 0]));
  const team = [];

  while (team.length < p.team_size && pool.length) {
    let best = null;
    for (const c of pool) {
      let gain = 0;
      let relevant = 0;
      for (const r of req) {
        const lv = c.levels[r.skill_id] || 0;
        if (lv > 0) relevant++;
        gain += Math.max(0, Math.min(lv, r.required_level) - cover[r.skill_id]) / r.required_level;
      }
      let overlap = 0;
      c.interestWords.forEach((w) => { if (projectWords.has(w)) overlap++; });
      const score = gain + 0.1 * Math.min(overlap, 3) + 0.02 * relevant;
      if (!best || score > best.score) best = { c, score, gain, relevant };
    }
    if (!best || best.relevant === 0) break;
    for (const r of req) {
      cover[r.skill_id] = Math.max(cover[r.skill_id], Math.min(best.c.levels[r.skill_id] || 0, r.required_level));
    }
    team.push({ user_id: best.c.id, contribution: Math.round((best.gain / req.length) * 1000) / 10 });
    pool = pool.filter((x) => x.id !== best.c.id);
  }
  if (!team.length) return null;
  db.transaction(() => {
    db.prepare('DELETE FROM team_members WHERE project_id=?').run(projectId);
    const ins = db.prepare('INSERT INTO team_members(project_id,user_id,contribution) VALUES (?,?,?)');
    team.forEach((m) => ins.run(projectId, m.user_id, m.contribution));
  })();
  return getProject(projectId);
}

function seedProjects() {
  if (db.prepare('SELECT 1 FROM projects LIMIT 1').get()) return;
  const admin = db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").get();
  if (!admin) return;
  const sid = db.prepare('SELECT id FROM skills WHERE name=?');
  const demo = [
    ['Платформа для веб-стартапа', 'Веб-сервис для стартапов с аналитикой и удобным интерфейсом', 4,
      { 'JavaScript': 4, 'UI/UX дизайн': 4, 'SQL': 3, 'Управление проектами': 3 }],
    ['Система анализа успеваемости', 'Дашборд и прогнозы успеваемости на основе данных студентов', 3,
      { 'Python': 4, 'Анализ данных': 4, 'Машинное обучение': 3 }],
    ['Мобильное приложение кампуса', 'Приложение с расписанием занятий и картой кампуса', 3,
      { 'Мобильная разработка': 4, 'UI/UX дизайн': 3, 'Тестирование': 3 }],
    ['Безопасный студенческий портал', 'Единый портал с защищённым входом и автоматическим развёртыванием', 3,
      { 'Кибербезопасность': 3, 'DevOps': 4, 'Node.js': 3 }],
  ];
  const insP = db.prepare('INSERT INTO projects(owner_id,title,description,team_size) VALUES (?,?,?,?)');
  const insS = db.prepare('INSERT INTO project_skills(project_id,skill_id,required_level) VALUES (?,?,?)');
  const ids = [];
  db.transaction(() => {
    for (const [title, desc, size, skills] of demo) {
      const pid = insP.run(admin.id, title, desc, size).lastInsertRowid;
      for (const [n, l] of Object.entries(skills)) { const row = sid.get(n); if (row) insS.run(pid, row.id, l); }
      ids.push(pid);
    }
  })();
  runMatching(ids[0]);
  runMatching(ids[1]);
}
seedProjects();

/* ---------- App ---------- */

/* Auth */
app.post('/api/auth/register', (req, res) => {
  const name = str(req.body.name, 80);
  const email = str(req.body.email, 120).toLowerCase();
  const password = String(req.body.password || '');
  if (name.length < 2) return res.status(400).json({ error: 'Введите имя (минимум 2 символа)' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Некорректный email' });
  if (password.length < 6) return res.status(400).json({ error: 'Пароль должен быть не короче 6 символов' });
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) {
    return res.status(409).json({ error: 'Этот email уже зарегистрирован' });
  }
  const id = db.prepare('INSERT INTO users(name,email,password_hash) VALUES (?,?,?)')
    .run(name, email, bcrypt.hashSync(password, 10)).lastInsertRowid;
  const user = db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(id);
  res.status(201).json({ token: jwt.sign({ id }, SECRET, { expiresIn: '7d' }), user });
});

app.post('/api/auth/login', (req, res) => {
  const email = str(req.body.email, 120).toLowerCase();
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) {
    return res.status(401).json({ error: 'Неверный email или пароль' });
  }
  res.json({ token: jwt.sign({ id: u.id }, SECRET, { expiresIn: '7d' }), user: publicUser(u) });
});

app.get('/api/auth/me', auth, (req, res) => res.json({ user: req.user }));

/* Skills */
app.get('/api/skills', (req, res) => {
  res.json({ skills: db.prepare('SELECT id, name FROM skills ORDER BY name').all() });
});
app.post('/api/skills', auth, (req, res) => {
  const name = str(req.body.name, 40);
  if (name.length < 2) return res.status(400).json({ error: 'Название навыка слишком короткое' });
  const ex = db.prepare('SELECT id FROM skills WHERE lower(name)=lower(?)').get(name);
  if (ex) return res.status(409).json({ error: 'Такой навык уже есть' });
  const id = db.prepare('INSERT INTO skills(name) VALUES (?)').run(name).lastInsertRowid;
  res.status(201).json({ skill: { id, name } });
});

/* Profile */
app.get('/api/profile', auth, (req, res) => {
  const u = db.prepare('SELECT id,name,email,role,interests FROM users WHERE id=?').get(req.user.id);
  const skills = db.prepare(
    'SELECT us.skill_id, s.name, us.level FROM user_skills us JOIN skills s ON s.id=us.skill_id WHERE us.user_id=? ORDER BY s.name').all(u.id);
  res.json({ profile: u, skills });
});
app.put('/api/profile', auth, (req, res) => {
  const name = str(req.body.name, 80);
  if (name.length < 2) return res.status(400).json({ error: 'Введите имя (минимум 2 символа)' });
  const interests = str(req.body.interests, 300);
  const items = normItems(req.body.skills);
  db.transaction(() => {
    db.prepare('UPDATE users SET name=?, interests=? WHERE id=?').run(name, interests, req.user.id);
    db.prepare('DELETE FROM user_skills WHERE user_id=?').run(req.user.id);
    const ins = db.prepare('INSERT INTO user_skills(user_id,skill_id,level) VALUES (?,?,?)');
    items.forEach((i) => ins.run(req.user.id, i.skill_id, i.level));
  })();
  res.json({ ok: true });
});

/* Projects: CRUD */
app.get('/api/projects', auth, (req, res) => {
  const q = str(req.query.q, 100);
  const skill = Number(req.query.skill) || 0;
  const status = str(req.query.status, 10);
  let sql = 'SELECT p.id FROM projects p WHERE 1=1';
  const args = [];
  if (q) { sql += ' AND (p.title LIKE ? OR p.description LIKE ?)'; args.push(`%${q}%`, `%${q}%`); }
  if (skill) { sql += ' AND EXISTS(SELECT 1 FROM project_skills WHERE project_id=p.id AND skill_id=?)'; args.push(skill); }
  if (status === 'open') sql += ' AND NOT EXISTS(SELECT 1 FROM team_members WHERE project_id=p.id)';
  if (status === 'formed') sql += ' AND EXISTS(SELECT 1 FROM team_members WHERE project_id=p.id)';
  sql += ' ORDER BY p.id DESC';
  res.json({ projects: db.prepare(sql).all(...args).map((r) => getProject(r.id)) });
});

app.get('/api/projects/:id', auth, (req, res) => {
  const p = getProject(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Проект не найден' });
  res.json({ project: p });
});

function readProjectBody(body) {
  const title = str(body.title, 120);
  const description = str(body.description, 1000);
  const team_size = Number(body.team_size);
  const skills = normItems(body.skills);
  if (title.length < 3) return { error: 'Название проекта — минимум 3 символа' };
  if (!Number.isInteger(team_size) || team_size < 2 || team_size > 10) return { error: 'Размер команды: от 2 до 10' };
  if (!skills.length) return { error: 'Укажите хотя бы одну нужную компетенцию' };
  return { title, description, team_size, skills };
}
function saveProjectSkills(id, skills) {
  db.prepare('DELETE FROM project_skills WHERE project_id=?').run(id);
  const ins = db.prepare('INSERT INTO project_skills(project_id,skill_id,required_level) VALUES (?,?,?)');
  skills.forEach((s) => ins.run(id, s.skill_id, s.level));
}

app.post('/api/projects', auth, (req, res) => {
  const d = readProjectBody(req.body);
  if (d.error) return res.status(400).json({ error: d.error });
  const id = db.transaction(() => {
    const pid = db.prepare('INSERT INTO projects(owner_id,title,description,team_size) VALUES (?,?,?,?)')
      .run(req.user.id, d.title, d.description, d.team_size).lastInsertRowid;
    saveProjectSkills(pid, d.skills);
    return pid;
  })();
  res.status(201).json({ project: getProject(id) });
});

app.put('/api/projects/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  const p = getProject(id);
  if (!p) return res.status(404).json({ error: 'Проект не найден' });
  if (!canEdit(req.user, p)) return res.status(403).json({ error: 'Можно менять только свои проекты' });
  const d = readProjectBody(req.body);
  if (d.error) return res.status(400).json({ error: d.error });
  db.transaction(() => {
    db.prepare('UPDATE projects SET title=?, description=?, team_size=? WHERE id=?').run(d.title, d.description, d.team_size, id);
    saveProjectSkills(id, d.skills);
    db.prepare('DELETE FROM team_members WHERE project_id=?').run(id); // требования изменились, команду нужно собрать заново
  })();
  res.json({ project: getProject(id) });
});

app.delete('/api/projects/:id', auth, (req, res) => {
  const p = getProject(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Проект не найден' });
  if (!canEdit(req.user, p)) return res.status(403).json({ error: 'Можно удалять только свои проекты' });
  db.prepare('DELETE FROM projects WHERE id=?').run(p.id);
  res.json({ ok: true });
});

/* Matching */
app.post('/api/projects/:id/match', auth, (req, res) => {
  const p = getProject(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Проект не найден' });
  if (!canEdit(req.user, p)) return res.status(403).json({ error: 'Подбирать команду может автор проекта' });
  const result = runMatching(p.id);
  if (!result) return res.status(422).json({ error: 'Не нашлось свободных студентов с нужными навыками' });
  res.json({ project: result });
});
app.delete('/api/projects/:id/team', auth, (req, res) => {
  const p = getProject(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Проект не найден' });
  if (!canEdit(req.user, p)) return res.status(403).json({ error: 'Нет доступа' });
  db.prepare('DELETE FROM team_members WHERE project_id=?').run(p.id);
  res.json({ project: getProject(p.id) });
});

app.delete('/api/projects/:id/team/:userId', auth, (req, res) => {
  const p = getProject(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Проект не найден' });
  if (!canEdit(req.user, p)) return res.status(403).json({ error: 'Нет доступа' });
  const r = db.prepare('DELETE FROM team_members WHERE project_id=? AND user_id=?').run(p.id, Number(req.params.userId));
  if (!r.changes) return res.status(404).json({ error: 'Этого студента нет в команде' });
  res.json({ project: getProject(p.id) });
});

app.get('/api/stats', auth, (req, res) => {
  const n = (sql) => db.prepare(sql).get().n;
  res.json({
    students: n("SELECT COUNT(*) AS n FROM users WHERE role='student'"),
    projects: n('SELECT COUNT(*) AS n FROM projects'),
    teams: n('SELECT COUNT(DISTINCT project_id) AS n FROM team_members'),
    skills: n('SELECT COUNT(*) AS n FROM skills'),
  });
});

/* Admin */
app.get('/api/admin/users', auth, adminOnly, (req, res) => {
  const users = db.prepare(
    `SELECT u.id, u.name, u.email, u.role, u.interests,
      (SELECT COUNT(*) FROM user_skills WHERE user_id=u.id) AS skills_count,
      (SELECT COUNT(*) FROM team_members WHERE user_id=u.id) AS teams_count
     FROM users u ORDER BY u.id`).all();
  res.json({ users });
});
app.delete('/api/admin/users/:id', auth, adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'Нельзя удалить самого себя' });
  const r = db.prepare('DELETE FROM users WHERE id=?').run(id);
  if (!r.changes) return res.status(404).json({ error: 'Пользователь не найден' });
  res.json({ ok: true });
});

server.listen(PORT, () => console.log(`SkillMatch запущен: http://localhost:${PORT}`));
