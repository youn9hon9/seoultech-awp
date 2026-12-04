const bcrypt = require("bcryptjs");
module.exports = function seed(db) {
  if (db.prepare("SELECT 1 FROM users WHERE email=?").get("demo@moa.local"))
    return;
  if (db.prepare("SELECT count(*) n FROM users").get().n)
    throw new Error("Demo seed requires an empty database.");
  const run = (sql, ...args) => db.prepare(sql).run(...args),
    hash = bcrypt.hashSync("MoaDemo2026!", 12);
  db.transaction(() => {
    const users = ["데모 사용자", "준서", "서연", "도윤", "지우"].map((name, i) =>
      Number(
        run(
          "INSERT INTO users(name,email,password_hash) VALUES (?,?,?)",
          name,
          i ? `member${i}@moa.local` : "demo@moa.local",
          hash,
        ).lastInsertRowid,
      ),
    );
    const p1 = Number(
        run(
          "INSERT INTO projects(owner_id,name,description) VALUES (?,?,?)",
          users[0],
          "고급웹프로그래밍 팀플",
          "01 · 시간 조율 시연 — 데모 사용자가 방장입니다. 내 시간표 불러오기, 응답·미응답·가능 시간 없음 비교, 현황판 구간 선택을 확인하세요.",
        ).lastInsertRowid,
      ),
      p2 = Number(
        run(
          "INSERT INTO projects(owner_id,name,description) VALUES (?,?,?)",
          users[0],
          "동아리 운영",
          "02 · 장소 조율 시연 — 시간은 이미 정해졌습니다. 데모 사용자가 장소를 입력해 약속을 확정하는 흐름을 확인하세요.",
        ).lastInsertRowid,
      );
    for (const p of [p1, p2])
      for (const u of users)
        run("INSERT INTO project_members VALUES (?,?)", p, u);
    for (const [kind, title, url] of [
      ["Notion", "프로젝트 문서", "https://www.notion.so/"],
      ["Meet", "공동 회의실", "https://meet.google.com/"],
      ["GitHub", "프로젝트 저장소", "https://github.com/"],
      ["Google Drive", "공유 자료 폴더", "https://drive.google.com/"],
    ])
      run(
        "INSERT INTO shortcuts(project_id,kind,title,url,description) VALUES (?,?,?,?,?)",
        p1,
        kind,
        title,
        url,
        "데모 예시 / Demo example",
      );
    const preset = Number(
      run(
        "INSERT INTO presets(user_id,academic_year,semester) VALUES (?,?,?)",
        users[0],
        2026,
        "2",
      ).lastInsertRowid,
    );
    for (const [title, weekday, start, end, place] of [
      ["고급웹프로그래밍", 3, 540, 660, "강의실 (예시)"],
      ["알고리즘", 5, 780, 900, ""],
      ["동아리 활동", 2, 1020, 1140, ""],
    ])
      run(
        "INSERT INTO schedule_entries(preset_id,title,weekday,start_min,end_min,place) VALUES (?,?,?,?,?,?)",
        preset,
        title,
        weekday,
        start,
        end,
        place,
      );
    for (const [i, name, p, status] of [
      [0, "주제 선정 회의", p1, "collecting"],
      [1, "중간 점검", p1, "collecting"],
      [2, "정기 모임", p2, "origins"],
      [3, "발표 연습", p1, "confirmed"],
    ]) {
      const confirmed = i >= 2;
      const id = Number(
        run(
          "INSERT INTO meetings(project_id,host_id,name,start_date,end_date,day_start,day_end,status,confirmed_date,confirmed_start,confirmed_end,time_revision,place_name,place_region,place_description,place_is_example) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          p,
          users[0],
          name,
          "2026-12-07",
          "2026-12-13",
          540,
          1260,
          status,
          confirmed ? "2026-12-09" : null,
          confirmed ? 1080 : null,
          confirmed ? 1200 : null,
          confirmed ? 1 : 0,
          i === 3 ? "모아 스터디 카페" : "",
          i === 3 ? "공릉역 주변" : "",
          i === 3 ? "가상 데모 장소 / Fictional demo venue" : "",
          i === 3 ? 1 : 0,
        ).lastInsertRowid,
      );
      for (const uid of users)
        run("INSERT INTO meeting_members VALUES (?,?)", id, uid);
      for (const uid of i === 0 ? users.slice(1, 4) : users) {
        run("INSERT INTO responses(meeting_id,user_id) VALUES (?,?)", id, uid);
        for (const d of ["2026-12-09", "2026-12-10"])
          for (let t = 1080; t < 1200; t += 30)
            run(
              "INSERT INTO availability_slots VALUES (?,?,?,?)",
              id,
              uid,
              d,
              t,
            );
      }
      if (confirmed)
        for (const uid of i === 2 ? users.slice(1) : users)
          run(
            "INSERT INTO departure_regions VALUES (?,?,?,?,?)",
            id,
            uid,
            "서울특별시",
            "노원구",
            1,
          );
      run(
        "INSERT INTO meeting_events(meeting_id,code) VALUES (?,?)",
        id,
        i === 3 ? "confirmed" : i === 2 ? "time_confirmed" : "created",
      );
    }
  })();
  console.log("Moa demo data ready.");
};
