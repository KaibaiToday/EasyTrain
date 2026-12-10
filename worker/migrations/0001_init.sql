-- 与旧版 Python 实现同构的 D1 schema；新增若干查询索引（性能优先）。
PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  current_seq_qid INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  role TEXT NOT NULL DEFAULT 'learner',
  invite_code TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stem TEXT NOT NULL,
  qtype TEXT NOT NULL DEFAULT '单选题',
  module TEXT NOT NULL DEFAULT '未分组',
  difficulty TEXT NOT NULL DEFAULT '无',
  explanation TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{"options": [], "answer": []}',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  user_answer TEXT NOT NULL,
  correct INTEGER NOT NULL,
  timestamp TEXT DEFAULT CURRENT_TIMESTAMP,
  option_order TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL DEFAULT '',
  session_id INTEGER,
  elapsed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  tag TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, question_id)
);

CREATE TABLE IF NOT EXISTS exam_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  mode TEXT NOT NULL,
  question_ids TEXT NOT NULL,
  start_time TEXT NOT NULL,
  duration INTEGER NOT NULL,
  completed INTEGER DEFAULT 0,
  score REAL,
  paper TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS option_orders (
  user_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  order_json TEXT NOT NULL,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, question_id)
);

CREATE TABLE IF NOT EXISTS seq_progress (
  user_id INTEGER NOT NULL,
  scope TEXT NOT NULL,
  qid INTEGER,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, scope)
);

CREATE TABLE IF NOT EXISTS question_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '其他',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS practice_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  mode TEXT NOT NULL DEFAULT 'single',
  started_at TEXT NOT NULL,
  last_at TEXT NOT NULL DEFAULT '',
  ended_at TEXT,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS review_schedule (
  user_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  interval_days INTEGER NOT NULL DEFAULT 0,
  ease REAL NOT NULL DEFAULT 2.5,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  last_result TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, question_id)
);

CREATE TABLE IF NOT EXISTS supervisor_links (
  supervisor_id INTEGER NOT NULL,
  learner_id INTEGER NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (supervisor_id, learner_id)
);

CREATE TABLE IF NOT EXISTS supervisor_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supervisor_id INTEGER NOT NULL,
  learner_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'bind',
  status TEXT NOT NULL DEFAULT 'pending',
  learner_status TEXT NOT NULL DEFAULT 'pending',
  admin_status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 索引：旧生产库只有 2 个，这里是性能基线（见 GOAL.md）
CREATE INDEX IF NOT EXISTS idx_history_user_q ON history(user_id, question_id);
CREATE INDEX IF NOT EXISTS idx_history_user_time ON history(user_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_history_session ON history(session_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_history_client ON history(user_id, client_id) WHERE client_id != '';
CREATE INDEX IF NOT EXISTS idx_review_due ON review_schedule(user_id, due_date);
CREATE INDEX IF NOT EXISTS idx_sessions_open ON practice_sessions(user_id, ended_at);
CREATE INDEX IF NOT EXISTS idx_questions_qtype ON questions(qtype);
CREATE INDEX IF NOT EXISTS idx_questions_module ON questions(module);
CREATE INDEX IF NOT EXISTS idx_feedback_open ON question_feedback(status);