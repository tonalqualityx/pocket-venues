-- Pocket Venues schema (D1 / SQLite). Dates are ISO strings (UTC) unless noted.
-- Rows that other records point at without a foreign key (hellos, reports) use AUTOINCREMENT, so a deleted
-- profile's id is never handed to a new profile. Not deployed anywhere yet, so this migration was edited in place.

CREATE TABLE places (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  name_lc TEXT NOT NULL
);
CREATE INDEX idx_places_name_lc ON places(name_lc);
CREATE INDEX idx_places_lat_lng ON places(lat, lng);
CREATE INDEX idx_places_name_state ON places(name, state);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  role_pref TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  adult_confirmed_at TEXT,
  verified_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE login_tokens (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  next TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE artists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  image_id INTEGER REFERENCES images(id) ON DELETE SET NULL,
  genres TEXT NOT NULL DEFAULT '[]',
  bio TEXT NOT NULL DEFAULT '',
  place_id INTEGER NOT NULL REFERENCES places(id),
  travel_radius INTEGER NOT NULL DEFAULT 50,      -- miles; 0 = "I tour"
  lineup TEXT NOT NULL DEFAULT 'solo',            -- solo | duo | trio | band
  set_length TEXT NOT NULL DEFAULT '60',          -- 30 | 45 | 60 | 90
  originals TEXT NOT NULL DEFAULT 'originals',    -- originals | mostly | mix | covers
  payment TEXT NOT NULL DEFAULT 'tips',           -- tips | hat | guarantee | flexible
  payment_min INTEGER,
  embeds TEXT NOT NULL DEFAULT '[]',              -- JSON [{kind,url,embed}]
  website TEXT,
  social TEXT,
  contact_method TEXT NOT NULL DEFAULT 'email',
  contact_value TEXT NOT NULL DEFAULT '',
  accent TEXT NOT NULL DEFAULT 'clay',
  needs_power INTEGER NOT NULL DEFAULT 0,
  needs_pa TEXT NOT NULL DEFAULT 'own',           -- own | provided | either
  needs_stay INTEGER NOT NULL DEFAULT 0,
  all_ages INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active',          -- active | hidden
  admin_hidden INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_artists_user ON artists(user_id);
CREATE INDEX idx_artists_place ON artists(place_id);

CREATE TABLE venues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  image_id INTEGER REFERENCES images(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'living_room',
  capacity TEXT NOT NULL DEFAULT '10-20',
  description TEXT NOT NULL DEFAULT '',
  genres TEXT NOT NULL DEFAULT '[]',
  formats TEXT NOT NULL DEFAULT '[]',
  sound TEXT NOT NULL DEFAULT 'acoustic',         -- acoustic | amplified | loud
  offers TEXT NOT NULL DEFAULT '[]',              -- food | stay | pa | piano | parking
  payment TEXT NOT NULL DEFAULT 'tips',           -- tips | donation | fee | door | flexible
  all_ages INTEGER NOT NULL DEFAULT 1,
  access_note TEXT NOT NULL DEFAULT '',
  place_id INTEGER NOT NULL REFERENCES places(id),
  private_address TEXT NOT NULL DEFAULT '',       -- OWNER ONLY. Never rendered or returned to anyone else.
  contact_method TEXT NOT NULL DEFAULT 'email',
  contact_value TEXT NOT NULL DEFAULT '',
  accent TEXT NOT NULL DEFAULT 'pine',
  alerts_on INTEGER NOT NULL DEFAULT 0,
  alert_radius INTEGER NOT NULL DEFAULT 50,
  alert_genres TEXT NOT NULL DEFAULT '[]',
  alerts_paused INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  admin_hidden INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_venues_user ON venues(user_id);
CREATE INDEX idx_venues_place ON venues(place_id);

CREATE TABLE tours (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  draw TEXT NOT NULL DEFAULT 'unsure',            -- 0-10 | 10-25 | 25+ | unsure
  ask_lineup TEXT NOT NULL DEFAULT 'solo',
  ask_set_length TEXT NOT NULL DEFAULT '60',
  ask_pay TEXT NOT NULL DEFAULT 'tips',
  needs TEXT NOT NULL DEFAULT '[]',               -- floor | bed | meal | pa | none
  status TEXT NOT NULL DEFAULT 'live',            -- live | hidden
  admin_hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_tours_artist ON tours(artist_id);

CREATE TABLE tour_stops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tour_id INTEGER NOT NULL REFERENCES tours(id) ON DELETE CASCADE,
  place_id INTEGER NOT NULL REFERENCES places(id),
  date_from TEXT NOT NULL,                        -- YYYY-MM-DD
  date_to TEXT NOT NULL,
  flexible INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_stops_tour ON tour_stops(tour_id);
CREATE INDEX idx_stops_dates ON tour_stops(date_to);

CREATE TABLE tour_alerts (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  tour_id INTEGER NOT NULL REFERENCES tours(id) ON DELETE CASCADE,
  stop_id INTEGER NOT NULL REFERENCES tour_stops(id) ON DELETE CASCADE,
  artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  distance_mi INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  seen_at TEXT,
  dismissed_at TEXT,
  responded_at TEXT,
  emailed_at TEXT,
  UNIQUE (venue_id, stop_id)
);
CREATE INDEX idx_alerts_venue ON tour_alerts(venue_id);

CREATE TABLE alert_mutes (
  venue_id INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (venue_id, artist_id)
);

CREATE TABLE hellos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_type TEXT NOT NULL,                        -- artist | venue
  from_id INTEGER NOT NULL,
  from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_type TEXT NOT NULL,
  to_id INTEGER NOT NULL,
  to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  date_from TEXT,
  date_to TEXT,
  tour_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',         -- pending | accepted | declined
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE INDEX idx_hellos_to ON hellos(to_user_id, status);
CREATE INDEX idx_hellos_from ON hellos(from_user_id, created_at);

CREATE TABLE blocks (
  blocker_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_user_id, blocked_user_id)
);

CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,                      -- artist | venue | tour | hello
  target_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

-- Every email the system sends or, in demo mode, would send. Sign-in emails never store the link.
CREATE TABLE email_log (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT,
  mode TEXT NOT NULL,                             -- demo | sent | failed
  created_at TEXT NOT NULL
);
