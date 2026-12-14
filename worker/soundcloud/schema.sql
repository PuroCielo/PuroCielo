CREATE TABLE IF NOT EXISTS login (
  challenge TEXT PRIMARY KEY,
  state TEXT UNIQUE NOT NULL,
  browser TEXT NOT NULL,
  expires INTEGER NOT NULL,
  code TEXT
);
CREATE INDEX IF NOT EXISTS expiry ON login(expires);
CREATE TABLE IF NOT EXISTS sessions (
  digest TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  expires INTEGER NOT NULL,
  busy INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS pages (
  digest TEXT NOT NULL,
  resource TEXT NOT NULL,
  position INTEGER NOT NULL,
  query TEXT NOT NULL,
  expires INTEGER NOT NULL,
  PRIMARY KEY(digest,resource,position)
);
CREATE INDEX IF NOT EXISTS page_expiry ON pages(expires);
