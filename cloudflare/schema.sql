CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  player_name TEXT NOT NULL,
  player_age INTEGER NOT NULL,
  guardian_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  program TEXT NOT NULL,
  trial_date TEXT NOT NULL,
  preferred_time TEXT,
  time_of_day TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  internal_notes TEXT,
  ip_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_bookings_phone ON bookings(phone);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_ip ON bookings(ip_hash, created_at);
