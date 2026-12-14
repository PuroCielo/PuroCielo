CREATE TABLE IF NOT EXISTS login (
  challenge TEXT PRIMARY KEY,
  state TEXT UNIQUE NOT NULL,
  browser TEXT NOT NULL,
  expires INTEGER NOT NULL,
  code TEXT
);
CREATE INDEX IF NOT EXISTS expiry ON login(expires);
