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
