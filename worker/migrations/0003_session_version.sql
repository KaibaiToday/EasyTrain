-- 会话撤销：写请求会核对 Cookie 里的版本号与该列是否一致。
-- 删除用户、重置密码、改角色时递增，旧会话立即失效（详见 CODE_REVIEW #3）。
-- 注意：若用 schema.sql 手工建表则已含该列；存量库执行本迁移即可。
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
