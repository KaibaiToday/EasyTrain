-- 用户题库范围：按模块授权。
-- 语义（2026-10-29 起，与 worker/src/scope.ts 一致）：
--   无行 = 看不到任何题目（新用户默认）；有行 = 只能看这些 module；
--   行里出现 '*' = 全部模块；role = 'admin' 不受本表限制。
-- ⚠️ 本迁移最初写的是「无行 = 不受限」，该语义已废弃——注释只作历史记录，别照它实现。
CREATE TABLE IF NOT EXISTS user_scopes (
  user_id INTEGER NOT NULL,
  module TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, module)
);

CREATE INDEX IF NOT EXISTS idx_user_scopes_user ON user_scopes(user_id);
