-- 与旧版 Python 实现同构的 D1 schema；新增若干查询索引（性能优先）。
PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  current_seq_qid INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  role TEXT NOT NULL DEFAULT 'learner',
  invite_code TEXT NOT NULL DEFAULT '',
  session_version INTEGER NOT NULL DEFAULT 0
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
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  requester_id INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_supervisor_requests_pending_pair
  ON supervisor_requests(supervisor_id, learner_id, kind) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_supervisor_links_learner ON supervisor_links(learner_id);

-- 用户题库范围：按模块授权，默认最小可见。
--   无行 = 看不到任何题目（新用户默认态，空结果而不是不受限）；
--   ⚠️ 例外：user_scopes 查询抛错时 scope.ts 兜底放行（CODE_REVIEW #2 的已知取舍）；
--   有行 = 只能看这些 module；行里出现 '*' = 全部模块（含以后新增）；
--   role = 'admin' 永远不受限（管理员判定见 worker/src/scope.ts，不靠本表）。
-- 注意：2026-10-29 之前这里是「无行 = 不受限」，语义已反转，改动见 PLAN.md 变更记录。
CREATE TABLE IF NOT EXISTS user_scopes (
  user_id INTEGER NOT NULL,
  module TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, module)
);

-- 索引：旧生产库只有 2 个，这里是性能基线（共 10 个；`questions.playable` 冗余列已移除，别再补回来）
CREATE INDEX IF NOT EXISTS idx_history_user_q ON history(user_id, question_id);
CREATE INDEX IF NOT EXISTS idx_history_user_time ON history(user_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_history_session ON history(session_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_history_client ON history(user_id, client_id) WHERE client_id != '';
CREATE INDEX IF NOT EXISTS idx_review_due ON review_schedule(user_id, due_date);
CREATE INDEX IF NOT EXISTS idx_sessions_open ON practice_sessions(user_id, ended_at);
CREATE INDEX IF NOT EXISTS idx_questions_qtype ON questions(qtype);
CREATE INDEX IF NOT EXISTS idx_questions_module ON questions(module);
CREATE INDEX IF NOT EXISTS idx_feedback_open ON question_feedback(status);
CREATE INDEX IF NOT EXISTS idx_user_scopes_user ON user_scopes(user_id);

-- 题库邀请码与个人监督邀请码分别保存。
CREATE TABLE IF NOT EXISTS invite_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash TEXT NOT NULL UNIQUE,
  code_suffix TEXT NOT NULL,
  label TEXT NOT NULL,
  max_redemptions INTEGER CHECK (max_redemptions > 0),
  redemption_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  disabled_at INTEGER
);

CREATE TABLE IF NOT EXISTS invite_code_modules (
  invite_code_id INTEGER NOT NULL REFERENCES invite_codes(id),
  module TEXT NOT NULL CHECK (module <> '*'),
  PRIMARY KEY (invite_code_id, module)
);

CREATE TABLE IF NOT EXISTS invite_code_redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invite_code_id INTEGER NOT NULL REFERENCES invite_codes(id),
  user_id INTEGER NOT NULL,
  redeemed_at INTEGER NOT NULL,
  granted_modules TEXT NOT NULL,
  UNIQUE (invite_code_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_invite_redemptions_code ON invite_code_redemptions(invite_code_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_invite_redemptions_user ON invite_code_redemptions(user_id, id DESC);

-- 写入兑换记录时，在同一条 SQL 语句中占用名额并发放权限。
CREATE TRIGGER IF NOT EXISTS grant_invite_code_redemption
AFTER INSERT ON invite_code_redemptions
BEGIN
  UPDATE invite_codes SET redemption_count = redemption_count + 1 WHERE id = NEW.invite_code_id;
  INSERT INTO user_scopes (user_id, module)
    SELECT NEW.user_id, value FROM json_each(NEW.granted_modules) WHERE true
    ON CONFLICT (user_id, module) DO NOTHING;
END;

CREATE TABLE IF NOT EXISTS invite_code_attempts (
  bucket TEXT PRIMARY KEY NOT NULL,
  window INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invite_code_attempts_window ON invite_code_attempts(window);
