-- Moa v2: direct decisions, scoped membership and semester timetables.
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, google_sub TEXT UNIQUE, created_at TEXT NOT NULL DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS projects (
 id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80), description TEXT NOT NULL DEFAULT '',
 invite_generation INTEGER NOT NULL DEFAULT 0 CHECK(invite_generation BETWEEN 0 AND 6),
 created_at TEXT NOT NULL DEFAULT(datetime('now'))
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
 status TEXT NOT NULL DEFAULT 'collecting' CHECK(status IN ('collecting','origins','confirmed')),
 confirmed_date TEXT, confirmed_start INTEGER, confirmed_end INTEGER,
 time_revision INTEGER NOT NULL DEFAULT 0,
 participants_locked INTEGER NOT NULL DEFAULT 0 CHECK(participants_locked IN (0,1)),
 place_name TEXT NOT NULL DEFAULT '', place_region TEXT NOT NULL DEFAULT '', place_description TEXT NOT NULL DEFAULT '',
 place_url TEXT NOT NULL DEFAULT '', place_is_example INTEGER NOT NULL DEFAULT 0 CHECK(place_is_example IN (0,1)),
 place_is_area INTEGER NOT NULL DEFAULT 0 CHECK(place_is_area IN (0,1)),
 invite_generation INTEGER NOT NULL DEFAULT 0 CHECK(invite_generation BETWEEN 0 AND 6),
 created_at TEXT NOT NULL DEFAULT(datetime('now')),
 expires_at INTEGER NOT NULL DEFAULT 0,
 CHECK((confirmed_date IS NULL AND confirmed_start IS NULL AND confirmed_end IS NULL) OR
       (confirmed_date IS NOT NULL AND confirmed_start IS NOT NULL AND confirmed_end IS NOT NULL AND confirmed_start>=0 AND confirmed_start<confirmed_end AND confirmed_end<=1440)),
 CHECK(status='collecting' OR confirmed_date IS NOT NULL), CHECK(status!='confirmed' OR length(trim(place_name))>0)
);
CREATE TABLE IF NOT EXISTS meeting_members (
 meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id), PRIMARY KEY(meeting_id,user_id)
);
CREATE TABLE IF NOT EXISTS project_exclusions (
 project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id), PRIMARY KEY(project_id,user_id)
);
CREATE TABLE IF NOT EXISTS meeting_exclusions (
 meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id), PRIMARY KEY(meeting_id,user_id)
);
CREATE TABLE IF NOT EXISTS invites (
 id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, share_token TEXT,
 project_id INTEGER UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
 meeting_id INTEGER UNIQUE REFERENCES meetings(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL, CHECK((project_id IS NULL)!=(meeting_id IS NULL))
);
CREATE TABLE IF NOT EXISTS shortcuts (
 id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
 meeting_id INTEGER REFERENCES meetings(id) ON DELETE CASCADE,
 kind TEXT NOT NULL DEFAULT '',
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 80), url TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '', CHECK((project_id IS NULL)!=(meeting_id IS NULL))
);
CREATE TABLE IF NOT EXISTS presets (
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 academic_year INTEGER NOT NULL CHECK(academic_year BETWEEN 2000 AND 2100),
 semester TEXT NOT NULL CHECK(semester IN ('1','summer','2','winter')),
 UNIQUE(user_id,academic_year,semester)
);
CREATE TABLE IF NOT EXISTS schedule_entries (
 id INTEGER PRIMARY KEY, preset_id INTEGER NOT NULL REFERENCES presets(id) ON DELETE CASCADE,
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 80), weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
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
 meeting_id INTEGER NOT NULL,user_id INTEGER NOT NULL,date TEXT NOT NULL,
 minute INTEGER NOT NULL CHECK(minute BETWEEN 0 AND 1410 AND minute%30=0),
 PRIMARY KEY(meeting_id,user_id,date,minute),
 FOREIGN KEY(meeting_id,user_id) REFERENCES responses(meeting_id,user_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS departure_regions (
 meeting_id INTEGER NOT NULL,user_id INTEGER NOT NULL,province TEXT NOT NULL,district TEXT NOT NULL,
 time_revision INTEGER NOT NULL, PRIMARY KEY(meeting_id,user_id),
 FOREIGN KEY(meeting_id,user_id) REFERENCES meeting_members(meeting_id,user_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS meeting_events (
 id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
 code TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT(datetime('now'))
);
CREATE INDEX IF NOT EXISTS project_member_user ON project_members(user_id);
CREATE INDEX IF NOT EXISTS meeting_member_user ON meeting_members(user_id);
CREATE INDEX IF NOT EXISTS meeting_project ON meetings(project_id);
CREATE INDEX IF NOT EXISTS meeting_expiry ON meetings(expires_at);
CREATE INDEX IF NOT EXISTS preset_user ON presets(user_id);
CREATE INDEX IF NOT EXISTS meeting_event ON meeting_events(meeting_id,id);
-- Retain for seven days after the confirmed end, or after the last candidate
-- day ends (24:00 KST) while no time is confirmed. Invite expiry is independent.
CREATE TRIGGER IF NOT EXISTS meeting_retention_insert AFTER INSERT ON meetings BEGIN
 UPDATE meetings SET expires_at=(CASE WHEN NEW.confirmed_date IS NOT NULL
  THEN unixepoch(NEW.confirmed_date || 'T00:00:00+09:00') + NEW.confirmed_end*60
  ELSE unixepoch(NEW.end_date || 'T00:00:00+09:00') + 86400 END + 604800)*1000
 WHERE id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS meeting_retention_update
 AFTER UPDATE OF end_date,confirmed_date,confirmed_end ON meetings BEGIN
 UPDATE meetings SET expires_at=(CASE WHEN NEW.confirmed_date IS NOT NULL
  THEN unixepoch(NEW.confirmed_date || 'T00:00:00+09:00') + NEW.confirmed_end*60
  ELSE unixepoch(NEW.end_date || 'T00:00:00+09:00') + 86400 END + 604800)*1000
 WHERE id=NEW.id;
END;
-- Every meeting participant must belong to its parent group.
CREATE TRIGGER IF NOT EXISTS meeting_member_group_insert BEFORE INSERT ON meeting_members
WHEN NOT EXISTS(SELECT 1 FROM meetings m JOIN project_members pm ON pm.project_id=m.project_id WHERE m.id=NEW.meeting_id AND pm.user_id=NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'meeting membership requires group membership'); END;
CREATE TRIGGER IF NOT EXISTS meeting_member_group_update BEFORE UPDATE OF meeting_id,user_id ON meeting_members
WHEN NOT EXISTS(SELECT 1 FROM meetings m JOIN project_members pm ON pm.project_id=m.project_id WHERE m.id=NEW.meeting_id AND pm.user_id=NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'meeting membership requires group membership'); END;
CREATE TRIGGER IF NOT EXISTS meeting_group_move BEFORE UPDATE OF project_id ON meetings
WHEN EXISTS(SELECT 1 FROM meeting_members mm WHERE mm.meeting_id=OLD.id AND NOT EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=NEW.project_id AND pm.user_id=mm.user_id))
BEGIN SELECT RAISE(ABORT, 'meeting participants must belong to destination group'); END;
CREATE TRIGGER IF NOT EXISTS group_member_key_update BEFORE UPDATE OF project_id,user_id ON project_members
WHEN (OLD.project_id!=NEW.project_id OR OLD.user_id!=NEW.user_id) AND EXISTS(SELECT 1 FROM meeting_members mm JOIN meetings m ON m.id=mm.meeting_id WHERE m.project_id=OLD.project_id AND mm.user_id=OLD.user_id)
BEGIN SELECT RAISE(ABORT, 'leave meetings before changing group membership'); END;
CREATE TRIGGER IF NOT EXISTS group_member_departure AFTER DELETE ON project_members BEGIN
 DELETE FROM meeting_members WHERE user_id=OLD.user_id AND meeting_id IN (SELECT id FROM meetings WHERE project_id=OLD.project_id);
END;
-- Optional place helper: public representative points, never home addresses.
CREATE TABLE IF NOT EXISTS place_helpers (
 meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
 generation TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 started_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS helper_origins (
 meeting_id INTEGER NOT NULL REFERENCES place_helpers(meeting_id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL, province TEXT NOT NULL, district TEXT NOT NULL,
 point_json TEXT NOT NULL, updated_at INTEGER NOT NULL,
 PRIMARY KEY(meeting_id,user_id),
 FOREIGN KEY(meeting_id,user_id) REFERENCES meeting_members(meeting_id,user_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS helper_results (
 meeting_id INTEGER PRIMARY KEY REFERENCES place_helpers(meeting_id) ON DELETE CASCADE,
 revision INTEGER NOT NULL, payload_json TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS helper_time_or_place_changed AFTER UPDATE OF time_revision,status ON meetings
 WHEN NEW.time_revision<>OLD.time_revision OR NEW.status='confirmed'
 BEGIN DELETE FROM place_helpers WHERE meeting_id=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS helper_origin_insert AFTER INSERT ON helper_origins BEGIN
 UPDATE place_helpers SET revision=revision+1 WHERE meeting_id=NEW.meeting_id;
 DELETE FROM helper_results WHERE meeting_id=NEW.meeting_id;
END;
CREATE TRIGGER IF NOT EXISTS helper_origin_update AFTER UPDATE ON helper_origins BEGIN
 UPDATE place_helpers SET revision=revision+1 WHERE meeting_id=NEW.meeting_id;
 DELETE FROM helper_results WHERE meeting_id=NEW.meeting_id;
END;
CREATE TRIGGER IF NOT EXISTS helper_origin_delete AFTER DELETE ON helper_origins BEGIN
 UPDATE place_helpers SET revision=revision+1 WHERE meeting_id=OLD.meeting_id;
 DELETE FROM helper_results WHERE meeting_id=OLD.meeting_id;
END;
CREATE TRIGGER IF NOT EXISTS helper_member_insert AFTER INSERT ON meeting_members BEGIN
 UPDATE place_helpers SET revision=revision+1 WHERE meeting_id=NEW.meeting_id;
 DELETE FROM helper_results WHERE meeting_id=NEW.meeting_id;
END;
CREATE TRIGGER IF NOT EXISTS helper_member_delete AFTER DELETE ON meeting_members BEGIN
 UPDATE place_helpers SET revision=revision+1 WHERE meeting_id=OLD.meeting_id;
 DELETE FROM helper_results WHERE meeting_id=OLD.meeting_id;
END;

CREATE TRIGGER IF NOT EXISTS confirmed_participants_insert AFTER INSERT ON meetings WHEN NEW.status='confirmed' BEGIN
 UPDATE meetings SET participants_locked=1 WHERE id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS confirmed_participants_update AFTER UPDATE OF status ON meetings WHEN NEW.status='confirmed' BEGIN
 UPDATE meetings SET participants_locked=1 WHERE id=NEW.id;
END;
CREATE TABLE IF NOT EXISTS meeting_absences (
 meeting_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT(datetime('now')),
 PRIMARY KEY(meeting_id,user_id),
 FOREIGN KEY(meeting_id,user_id) REFERENCES meeting_members(meeting_id,user_id) ON DELETE CASCADE
);
CREATE TRIGGER IF NOT EXISTS absence_insert AFTER INSERT ON meeting_absences BEGIN
 DELETE FROM helper_origins WHERE meeting_id=NEW.meeting_id AND user_id=NEW.user_id;
 UPDATE place_helpers SET revision=revision+1 WHERE meeting_id=NEW.meeting_id;
 DELETE FROM helper_results WHERE meeting_id=NEW.meeting_id;
END;
CREATE TRIGGER IF NOT EXISTS absence_delete AFTER DELETE ON meeting_absences BEGIN
 UPDATE place_helpers SET revision=revision+1 WHERE meeting_id=OLD.meeting_id;
 DELETE FROM helper_results WHERE meeting_id=OLD.meeting_id;
END;
PRAGMA user_version=8;
