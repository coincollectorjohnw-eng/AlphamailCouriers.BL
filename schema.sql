CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY,
  discord_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar TEXT,
  team TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  fleet_manager TEXT NOT NULL DEFAULT '',
  join_date TEXT NOT NULL,
  dues_from TEXT NOT NULL,          -- Monday of the first week they owe
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  is_manager INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  date TEXT NOT NULL,
  earnings INTEGER NOT NULL CHECK (earnings >= 0),
  plate TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS vans (
  id INTEGER PRIMARY KEY,
  plate TEXT NOT NULL UNIQUE,
  team TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  current_id INTEGER REFERENCES employees(id),
  last_id INTEGER REFERENCES employees(id),
  fu INTEGER NOT NULL DEFAULT 0,
  radio INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payments (
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  week TEXT NOT NULL,               -- Monday, YYYY-MM-DD
  amount INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reported','paid','waived')),
  confirmed_by INTEGER REFERENCES employees(id),
  PRIMARY KEY (employee_id, week)
);
CREATE TABLE IF NOT EXISTS locked_dues (
  employee_id INTEGER NOT NULL,
  week TEXT NOT NULL,
  amount INTEGER NOT NULL,
  PRIMARY KEY (employee_id, week)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO settings VALUES
  ('business_name','Alpha Mail Courier'),
  ('account_number','#9745440'),
  ('weekly_payment','25000'),
  ('announcement','');
