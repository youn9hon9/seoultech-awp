-- 공통 인증 테이블. 주제를 확정한 뒤 서비스 데이터 테이블을 추가하세요.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  google_sub    TEXT UNIQUE,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
 id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 kind TEXT NOT NULL CHECK(kind IN ('팀플','동아리','기타')),
 description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS project_members (
 project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id), PRIMARY KEY(project_id,user_id)
);
CREATE TABLE IF NOT EXISTS meetings (
 id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 host_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 start_date TEXT NOT NULL, end_date TEXT NOT NULL CHECK(end_date>=start_date),
 day_start INTEGER NOT NULL CHECK(day_start BETWEEN 0 AND 1410 AND day_start%30=0),
 day_end INTEGER NOT NULL CHECK(day_end BETWEEN 30 AND 1440 AND day_end%30=0 AND day_end>day_start),
 duration INTEGER NOT NULL CHECK(duration BETWEEN 30 AND 480 AND duration%30=0 AND duration<=day_end-day_start),
 status TEXT NOT NULL DEFAULT 'collecting' CHECK(status IN ('collecting','time_voting','origins','place_voting','confirmed')),
 confirmed_date TEXT, confirmed_start INTEGER, confirmed_end INTEGER,
 final_place_id INTEGER, created_at TEXT NOT NULL DEFAULT(datetime('now')),
 FOREIGN KEY(id,final_place_id) REFERENCES place_candidates(meeting_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS meeting_members (
 meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id), PRIMARY KEY(meeting_id,user_id)
);
CREATE TABLE IF NOT EXISTS invites (
 id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE,
 project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
 meeting_id INTEGER REFERENCES meetings(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL, CHECK((project_id IS NULL) != (meeting_id IS NULL))
);
CREATE TABLE IF NOT EXISTS shortcuts (
 id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
 meeting_id INTEGER REFERENCES meetings(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('Notion','Meet','GitHub','Google Drive')),
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 80), url TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '', CHECK((project_id IS NULL) != (meeting_id IS NULL))
);
CREATE TABLE IF NOT EXISTS presets (
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80)
);
CREATE TABLE IF NOT EXISTS schedule_entries (
 id INTEGER PRIMARY KEY, preset_id INTEGER NOT NULL REFERENCES presets(id) ON DELETE CASCADE,
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 80),
 weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
 start_min INTEGER NOT NULL CHECK(start_min BETWEEN 0 AND 1439),
 end_min INTEGER NOT NULL CHECK(end_min BETWEEN 1 AND 1440 AND end_min>start_min),
 place TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS responses (
 meeting_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
 submitted_at TEXT NOT NULL DEFAULT(datetime('now')), PRIMARY KEY(meeting_id,user_id),
 FOREIGN KEY(meeting_id,user_id) REFERENCES meeting_members(meeting_id,user_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS availability_slots (
 meeting_id INTEGER NOT NULL, user_id INTEGER NOT NULL, date TEXT NOT NULL,
 minute INTEGER NOT NULL CHECK(minute BETWEEN 0 AND 1410 AND minute%30=0),
 PRIMARY KEY(meeting_id,user_id,date,minute),
 FOREIGN KEY(meeting_id,user_id) REFERENCES responses(meeting_id,user_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS time_candidates (
 id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
 date TEXT NOT NULL, start_min INTEGER NOT NULL, end_min INTEGER NOT NULL CHECK(end_min>start_min),
 available_count INTEGER NOT NULL CHECK(available_count>0), UNIQUE(meeting_id,id), UNIQUE(meeting_id,date,start_min)
);
CREATE TABLE IF NOT EXISTS time_votes (
 meeting_id INTEGER NOT NULL, user_id INTEGER NOT NULL, candidate_id INTEGER NOT NULL,
 PRIMARY KEY(meeting_id,user_id),
 FOREIGN KEY(meeting_id,user_id) REFERENCES meeting_members(meeting_id,user_id) ON DELETE CASCADE,
 FOREIGN KEY(meeting_id,candidate_id) REFERENCES time_candidates(meeting_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS departure_regions (
 meeting_id INTEGER NOT NULL, user_id INTEGER NOT NULL, province TEXT NOT NULL, district TEXT NOT NULL,
 PRIMARY KEY(meeting_id,user_id),
 FOREIGN KEY(meeting_id,user_id) REFERENCES meeting_members(meeting_id,user_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS place_candidates (
 id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80), region TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '',
 is_example INTEGER NOT NULL DEFAULT 0 CHECK(is_example IN (0,1)),
 selected INTEGER NOT NULL DEFAULT 0 CHECK(selected IN (0,1)), UNIQUE(meeting_id,id)
);
CREATE TABLE IF NOT EXISTS place_votes (
 meeting_id INTEGER NOT NULL, user_id INTEGER NOT NULL, candidate_id INTEGER NOT NULL,
 PRIMARY KEY(meeting_id,user_id),
 FOREIGN KEY(meeting_id,user_id) REFERENCES meeting_members(meeting_id,user_id) ON DELETE CASCADE,
 FOREIGN KEY(meeting_id,candidate_id) REFERENCES place_candidates(meeting_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS meeting_events (
 id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
 message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT(datetime('now'))
);
CREATE INDEX IF NOT EXISTS meeting_member_user ON meeting_members(user_id);
CREATE INDEX IF NOT EXISTS project_member_user ON project_members(user_id);
CREATE INDEX IF NOT EXISTS meeting_project ON meetings(project_id);
CREATE INDEX IF NOT EXISTS preset_user ON presets(user_id);
CREATE INDEX IF NOT EXISTS meeting_event ON meeting_events(meeting_id,id);
