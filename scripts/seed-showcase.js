// Explicit demo enrichment. Additive and idempotent: never rewrites existing records.
module.exports = function showcase(db, today = "2026-12-02") {
  const all = db
    .prepare(
      "SELECT id,email FROM users WHERE email='demo@moa.local' OR email GLOB 'member[1-4]@moa.local'",
    )
    .all();
  const users = [
    "demo@moa.local",
    ...[1, 2, 3, 4].map((i) => `member${i}@moa.local`),
  ].map((email) => all.find((u) => u.email === email)?.id);
  if (users.some((id) => !id))
    throw Error("Showcase requires the existing Moa demo accounts.");
  const run = (sql, ...v) => db.prepare(sql).run(...v),
    get = (sql, ...v) => db.prepare(sql).get(...v);
  const date = (offset) =>
    new Date(Date.parse(today + "T12:00:00+09:00") + offset * 86400000)
      .toISOString()
      .slice(0, 10);
  const added = { groups: [], meetings: [], shortcuts: 0, entries: 0 };
  db.transaction(() => {
    const group = (name, owner, description, members) => {
      const old = get(
        "SELECT id FROM projects WHERE name=? AND owner_id=?",
        name,
        owner,
      );
      if (old) return old.id;
      const id = Number(
        run(
          "INSERT INTO projects(owner_id,name,description) VALUES(?,?,?)",
          owner,
          name,
          description,
        ).lastInsertRowid,
      );
      for (const uid of members)
        run("INSERT INTO project_members VALUES(?,?)", id, uid);
      added.groups.push(id);
      return id;
    };
    const primary = get(
      "SELECT id FROM projects WHERE owner_id=? AND name='고급웹프로그래밍 팀플'",
      users[0],
    )?.id;
    if (!primary)
      throw Error("Expected demo group was not found; no changes applied.");
    const study = group(
      "디자인 스터디",
      users[1],
      "확정된 약속과 공통 자료를 확인하는 QA 예시입니다.",
      users,
    );
    const external = group(
      "캡스톤디자인 3조",
      users[2],
      "04 · 참여자 권한 시연 — 서연이 방장이고 영홍은 참여자입니다. 시간 응답은 가능하지만 최종 시간·장소 결정과 방장 관리는 할 수 없습니다.",
      users,
    );
    group(
      "토익 스터디",
      users[0],
      "05 · 처음 시작 시연 — 영홍 혼자 있는 빈 그룹입니다. 첫 약속 만들기, 그룹 초대, 공통 바로가기 등록을 직접 해보세요.",
      [users[0]],
    );
    const link = (scope, id, title, url, description) => {
      const column = scope === "project" ? "project_id" : "meeting_id";
      if (
        get(`SELECT id FROM shortcuts WHERE ${column}=? AND title=?`, id, title)
      )
        return;
      run(
        `INSERT INTO shortcuts(${column},kind,title,url,description) VALUES(?,?,?,?,?)`,
        id,
        new URL(url).hostname,
        title,
        url,
        description,
      );
      added.shortcuts++;
    };
    for (const [title, url, desc] of [
      [
        "화면 디자인",
        "https://www.figma.com/",
        "Figma 서비스 첫 화면 · 공유 파일 예시",
      ],
      [
        "학교 공지",
        "https://www.seoultech.ac.kr/",
        "학교 홈페이지 · 학교 링크도 등록할 수 있습니다.",
      ],
      [
        "발표 참고 영상",
        "https://www.youtube.com/",
        "YouTube 첫 화면 · 참고 자료 예시",
      ],
    ])
      link("project", primary, title, url, desc);
    link(
      "project",
      study,
      "스터디 자료",
      "https://www.notion.so/",
      "Notion 첫 화면 · 실제 비공개 문서가 아닙니다.",
    );
    const preset = get(
      "SELECT id FROM presets WHERE user_id=? AND academic_year=2026 AND semester='2'",
      users[0],
    );
    if (preset)
      for (const [title, day, start, end, place] of [
        ["데이터베이스", 1, 600, 720, "미래관 강의실 (예시)"],
        ["데이터베이스", 4, 600, 720, "미래관 강의실 (예시)"],
        ["고급웹프로그래밍", 1, 840, 960, "강의실 (예시)"],
        ["팀플 자료 정리", 3, 630, 690, ""],
        ["점심 약속", 4, 720, 750, "학생식당 (예시)"],
        ["개인 공부", 5, 600, 720, "도서관 (예시)"],
      ]) {
        if (
          get(
            "SELECT id FROM schedule_entries WHERE preset_id=? AND title=? AND weekday=?",
            preset.id,
            title,
            day,
          )
        )
          continue;
        run(
          "INSERT INTO schedule_entries(preset_id,title,weekday,start_min,end_min,place) VALUES(?,?,?,?,?,?)",
          preset.id,
          title,
          day,
          start,
          end,
          place,
        );
        added.entries++;
      }
    // A second, empty semester demonstrates changing semesters without cluttering the current grid.
    run(
      "INSERT OR IGNORE INTO presets(user_id,academic_year,semester) VALUES(?,2025,'2')",
      users[0],
    );
    const meeting = (project, host, name, status, offset, mode) => {
      if (
        get(
          "SELECT id FROM meetings WHERE project_id=? AND name=?",
          project,
          name,
        )
      )
        return;
      const fixed = status !== "collecting",
        confirmed = status === "confirmed";
      const id = Number(
        run(
          "INSERT INTO meetings(project_id,host_id,name,start_date,end_date,day_start,day_end,status,confirmed_date,confirmed_start,confirmed_end,time_revision,place_name,place_region,place_description,place_is_example) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          project,
          host,
          name,
          date(offset),
          date(offset + 2),
          540,
          1260,
          status,
          fixed ? date(offset) : null,
          fixed ? 900 : null,
          fixed ? 960 : null,
          fixed ? 1 : 0,
          confirmed ? "교내 스터디룸 (예시)" : "",
          confirmed ? "학교 안에서 만납니다." : "",
          confirmed
            ? "화면 확인용 가상 장소입니다. 예약된 장소가 아닙니다."
            : "",
          confirmed ? 1 : 0,
        ).lastInsertRowid,
      );
      for (const uid of users)
        run("INSERT INTO meeting_members VALUES(?,?)", id, uid);
      if (mode !== "empty")
        for (let i = 0; i < (mode === "mixed" ? 4 : 5); i++) {
          run(
            "INSERT INTO responses(meeting_id,user_id) VALUES(?,?)",
            id,
            users[i],
          );
          // Last responder has explicitly submitted no available times; fifth is pending in mixed mode.
          if (mode === "mixed" && i === 3) continue;
          for (let d = 0; d < 3; d++)
            for (let min = 600 + i * 30; min < 780 + d * 60; min += 30)
              run(
                "INSERT INTO availability_slots VALUES(?,?,?,?)",
                id,
                users[i],
                date(offset + d),
                min,
              );
        }
      for (const code of fixed
        ? ["created", "time_confirmed", ...(confirmed ? ["confirmed"] : [])]
        : ["created"])
        run(
          "INSERT INTO meeting_events(meeting_id,code) VALUES(?,?)",
          id,
          code,
        );
      link(
        "meeting",
        id,
        "이번 약속 자료",
        "https://docs.google.com/",
        "Google 문서 첫 화면 · 해당 약속에서만 보이는 예시 링크",
      );
      added.meetings.push(id);
      return id;
    };
    meeting(
      primary,
      users[0],
      "UI 검토 · 응답 모으는 중",
      "collecting",
      5,
      "mixed",
    );
    meeting(
      primary,
      users[0],
      "역할 분담 · 첫 응답 대기",
      "collecting",
      6,
      "empty",
    );
    meeting(primary, users[0], "코드 리뷰 · 장소 정하기", "origins", 7, "all");
    meeting(primary, users[0], "지난 주 회고", "confirmed", -1, "all");
    meeting(study, users[1], "디자인 사례 읽기", "confirmed", 8, "all");
    meeting(
      external,
      users[2],
      "중간 발표 준비",
      "collecting",
      9,
      "mixed",
    );
    if (db.pragma("foreign_key_check").length)
      throw Error("Showcase FK check failed");
  })();
  return added;
};
