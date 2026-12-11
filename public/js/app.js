"use strict";
const $ = (s, root = document) => root.querySelector(s),
  app = $("#app"),
  dialog = $("#dialog");
let language = "ko";
try {
  language = localStorage.getItem("moa-language") === "en" ? "en" : "ko";
} catch {}
const state = {
  user: null,
  workspace: { projects: [], meetings: [] },
  presets: [],
  presetId: null,
  meeting: null,
  project: null,
  tab: "overview",
  routeVersion: 0,
  collapsed: false,
  mobileOpen: false,
  register: false,
  scheduleWeekend: false,
  timeDecision: null,
  placeDrafts: {},
  mobileScheduleView: "list",
};
const t = (ko, en) => (language === "en" ? en : ko);
const { bindValue, render, append } = window.MoaView;
const hm = (n) =>
  `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const inputTime = (n) => (n === 1440 ? "00:00" : hm(n));
const mins = (s) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
};
const endMins = (s) => (s === "00:00" ? 1440 : mins(s));
const dayName = (d) =>
  new Intl.DateTimeFormat(language === "en" ? "en" : "ko", {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2026, 10, 1 + d)));
const dateLabel = (d) =>
  new Intl.DateTimeFormat(language === "en" ? "en-GB" : "ko-KR", {
    month: "short",
    day: "numeric",
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(`${d}T00:00:00Z`));
const timestamp = (ms) =>
  new Intl.DateTimeFormat(language === "en" ? "en-GB" : "ko-KR", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Seoul",
  }).format(new Date(ms));
function todayPlus(n) {
  const date = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Seoul",
  });
  return new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
}
const statusLabel = (s) =>
  ({
    collecting: t("시간 조율 중", "Finding a time"),
    origins: t("장소 조율 중", "Choosing a place"),
    confirmed: t("확정", "Confirmed"),
  })[s];
const timeText = (m) =>
  `${dateLabel(m.confirmed_date)} · ${hm(m.confirmed_start)}–${hm(m.confirmed_end)} KST`;
function dates(m) {
  const list = [];
  for (
    let d = Date.parse(m.start_date);
    d <= Date.parse(m.end_date);
    d += 86400000
  )
    list.push(new Date(d).toISOString().slice(0, 10));
  return list;
}
function authError(message) {
  const ko = {
    "Invalid email or password": "이메일 또는 비밀번호를 확인하세요.",
    "Email already registered": "이미 가입된 이메일입니다.",
    "A valid email is required": "올바른 이메일을 입력하세요.",
    "Name is required (max 50 characters)": "이름을 50자 이내로 입력하세요.",
    "Password must be 8+ characters and at most 72 bytes":
      "비밀번호는 8자 이상, 72바이트 이내로 입력하세요.",
    "Authentication required": "로그인이 필요합니다.",
    "Google login is not configured":
      "Google 로그인이 아직 설정되지 않았습니다. 이메일로 로그인하세요.",
    "Google credential is required": "Google 계정을 다시 선택하세요.",
    "Invalid Google credential":
      "Google 인증을 확인하지 못했습니다. 다시 로그인하세요.",
  };
  const en = {
    "이 이메일로 만든 계정이 있습니다. 기존 방식으로 로그인해 주세요.":
      "An account with this email already exists. Use your original sign-in method.",
    "이미 등록된 Google 계정입니다. 다시 시도해 주세요.":
      "This Google account is already registered. Please try again.",
  };
  return language === "ko" ? ko[message] || message : en[message] || message;
}
async function api(path, method = "GET", body) {
  let r;
  try {
    r = await fetch(`/api${path}`, {
      method,
      headers: {
        "Accept-Language": language,
        ...(method === "GET" ? {} : { "X-Moa-Request": "1" }),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(
      t(
        "연결하지 못했습니다. 입력은 유지됩니다. 다시 시도하세요.",
        "Could not connect. Your input is preserved. Please try again.",
      ),
    );
  }
  let data;
  try {
    data = await r.json();
  } catch {
    const error = new Error(
      t(
        "서버 응답을 읽지 못했습니다. 다시 시도하세요.",
        "Could not read the server response. Try again.",
      ),
    );
    error.status = r.status;
    throw error;
  }
  if (!r.ok) {
    const err = new Error(authError(data.message));
    err.status = r.status;
    err.code = data.code;
    err.field = data.field;
    if (
      data.code === "demo_expired" ||
      (r.status === 401 && state.workspace.demo)
    ) {
      endLocalSession();
      login(false);
      toast(
        t(
          "체험이 종료되었습니다. 새 체험을 시작하세요.",
          "This demo has ended. Start a new demo.",
        ),
      );
    }
    throw err;
  }
  if (method !== "GET" && typeof data.message === "string") toast(data.message);
  return data;
}
let toastTimer, actionAreaObserver;
function observeActionArea() {
  actionAreaObserver?.disconnect();
  const area = $(".sticky-actions");
  const update = () =>
    document.documentElement.style.setProperty(
      "--action-area-height",
      `${area?.getBoundingClientRect().height || 0}px`,
    );
  update();
  if (area) {
    actionAreaObserver = new ResizeObserver(update);
    actionAreaObserver.observe(area);
  }
}
function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("visible"), 3500);
}
function field(label, name, value = "", type = "text", extra = "") {
  return `<label class="field">${bindValue(label)}<input name="${name}" type="${type}" value="${bindValue(value)}" ${extra}></label>`;
}
function authPasswordField(register) {
  return `<div class="auth-password-field"><label for="auth-password">${t("비밀번호", "Password")}</label><div class="auth-password-control"><input id="auth-password" name="password" type="password" required minlength="8" autocomplete="${register ? "new-password" : "current-password"}"><button type="button" data-action="toggle-auth-password" aria-controls="auth-password" aria-label="${t("비밀번호 보기", "Show password")}" aria-pressed="false">${t("보기", "Show")}</button></div>${register ? `<small class="meta">${t("8자 이상 입력하세요.", "Use at least 8 characters.")}</small>` : ""}</div>`;
}
function select(label, name, options, value) {
  return `<label class="field">${bindValue(label)}<select name="${name}" aria-label="${bindValue(label)}" required>${options.map(([v, label]) => `<option value="${bindValue(v)}" ${String(v) === String(value) ? "selected" : ""}>${bindValue(label)}</option>`).join("")}</select></label>`;
}
const button = (label, action, extra = "", css = "") =>
  `<button type="button" class="${css}" data-action="${action}" ${extra}>${bindValue(label)}</button>`;
const errorHtml = '<p class="error" role="alert"></p>';
function bindForm(form, fn, pendingLabel = "") {
  const error = $(".error", form);
  error.id ||= `form-error-${++bindForm.serial}`;
  const progress = pendingLabel ? document.createElement("p") : null;
  if (progress) {
    progress.className = "sr-only";
    progress.setAttribute("role", "status");
    app.append(progress);
  }
  form.addEventListener("input", (ev) => {
    ev.target.removeAttribute("aria-invalid");
    if (ev.target.getAttribute("aria-describedby") === error.id)
      ev.target.removeAttribute("aria-describedby");
  });
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const b = $("button[type=submit]", form);
    if (b?.disabled) return;
    const originalLabel = b?.textContent;
    if (b) b.disabled = true;
    if (pendingLabel) {
      if (b) b.textContent = pendingLabel;
      form.setAttribute("aria-busy", "true");
      progress.textContent = pendingLabel;
    }
    $(".error", form).textContent = "";
    try {
      await fn(Object.fromEntries(new FormData(form)), form);
    } catch (err) {
      if (err.code === "stale_collection") {
        if (dialog.contains(form)) dialog.close();
        await route();
        toast(err.message);
        return;
      }
      error.textContent = err.message;
      const control =
        form.elements.namedItem(err.field) ||
        form.elements.namedItem(
          { start: "day_start", end: "day_end" }[err.field],
        );
      if (control && form.isConnected) {
        control.setAttribute("aria-invalid", "true");
        control.setAttribute("aria-describedby", error.id);
        control.focus();
      }
    } finally {
      if (b) {
        b.disabled = false;
        if (pendingLabel) b.textContent = originalLabel;
      }
      if (pendingLabel) {
        form.removeAttribute("aria-busy");
        progress.textContent = "";
      }
    }
  };
}
bindForm.serial = 0;
function modal(title, body, fn, label = t("저장", "Save"), secondary = "") {
  render(
    dialog,
    `<form><h2 id="dialog-title">${bindValue(title)}</h2><div class="stack">${body}</div>${errorHtml}<div class="buttons">${secondary}${button(t("취소", "Cancel"), "close")}<button type="submit" class="primary">${bindValue(label)}</button></div></form>`,
  );
  const form = $("form", dialog);
  bindForm(form, async (v, f) => {
    await fn(v, f);
    if (dialog.open && $("form", dialog) === form) dialog.close();
  });
  dialog.showModal();
}
function confirmation(title, message, fn, label = t("확인", "Confirm")) {
  modal(title, `<p>${bindValue(message)}</p>`, fn, label);
}
function namedDelete(title, name, fn, message = "") {
  modal(
    title,
    `${message ? `<p class="retention-warning">${bindValue(message)}</p>` : ""}<p>${bindValue(t("연결된 응답과 자료도 삭제됩니다. 삭제하려는 이름을 정확히 입력하세요.", "Related responses and links will also be deleted. Type the exact name to continue."))}</p><p><strong>${bindValue(name)}</strong></p>${field(t("이름 재입력", "Type the name"), "confirm_name", "", "text", 'required autocomplete="off"')}`,
    async (v) => fn(v.confirm_name),
    t("삭제", "Delete"),
  );
  const input = dialog.querySelector('[name="confirm_name"]');
  const submit = dialog.querySelector('button[type="submit"]');
  submit.className = "danger-solid";
  submit.disabled = true;
  input.addEventListener("input", () => {
    submit.disabled = input.value !== name;
  });
}
async function refresh() {
  state.workspace = await api("/workspace");
  clearOtherDemoDrafts(state.workspace.demo?.namespace);
}
function nav(hash, replace = false) {
  state.mobileOpen = false;
  if (replace) {
    history.replaceState(history.state, "", hash);
    route(true);
    return;
  }
  if (location.hash === hash) route();
  else location.hash = hash;
}
function applyLanguage() {
  document.documentElement.lang = language;
  document.title = "고급웹프로그래밍 팀플";
  $(".skip").textContent = t("본문으로 이동", "Skip to content");
}
function sidebarGroups() {
  const order = state.workspace.demo?.group_order;
  if (!order) return state.workspace.projects;
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...state.workspace.projects].sort(
    (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity),
  );
}
function languagePicker() {
  return `<details class="language-menu"><summary role="button" class="language-switch" data-action="language"><img src="/images/globe.svg" width="18" height="18" alt=""><span lang="en">Language</span></summary><div class="language-options" role="group" aria-label="${t("표시 언어", "Display language")}">${[
    ["ko", "한국어"],
    ["en", "English"],
  ]
    .map(
      ([value, label]) =>
        `<button type="button" data-action="set-language" data-language="${value}" lang="${value}" aria-pressed="${language === value}">${label}<span class="language-check" aria-hidden="true">${language === value ? "✓" : ""}</span></button>`,
    )
    .join("")}</div></details>`;
}
function iconButton(icon, label, action, cls = "") {
  return `<button type="button" data-action="${action}" class="icon-button ${cls}" aria-label="${bindValue(label)}" title="${bindValue(label)}"><img src="/images/material/${icon}.svg" width="24" height="24" alt=""></button>`;
}
const timezoneNote = () =>
  `<p class="timezone-note">${t("한국 표준시(KST, UTC+09:00) 기준", "Korea Standard Time (KST, UTC+09:00)")}</p>`;
let toolbarObserver;
function shell(content, breadcrumb = t("내 그룹", "My groups"), toolbar = "") {
  applyLanguage();
  // One surface per task; specialized group/overview/timetable surfaces own theirs.
  if (!content.includes('class="work-surface')) {
    const narrow = content.includes("form-panel") ? " task-form-surface" : "";
    content = `<article class="work-surface task-surface${narrow}">${content}</article>`;
  }
  const hash = location.hash,
    mid = Number(hash.match(/^#meeting\/(\d+)/)?.[1]);
  const active = mid
    ? state.workspace.meetings.find((m) => m.id === mid)?.project_id
    : Number(hash.match(/^#(?:project|group)(?:-members|-links)?\/(\d+)/)?.[1]);
  render(
    app,
    `<div class="layout ${state.collapsed ? "collapsed" : ""} ${state.mobileOpen ? "mobile-open" : ""}">${button(t("메뉴 닫기", "Close menu"), "menu", "", "screen-overlay")}<aside id="group-sidebar" class="sidebar" aria-label="${t("그룹 탐색", "Group navigation")}"><div class="between"><a href="#groups" class="brand">MOA</a>${iconButton("left_panel_close", t("사이드바 접기", "Collapse sidebar"), "collapse")}</div>${button(t("새 그룹 만들기", "Create a group"), "new-project", "", "new")}<p class="nav-label">${t("내 그룹", "My groups")}</p><nav class="history">${
      sidebarGroups()
        .map(
          (g) =>
            `<a href="#group/${g.id}" class="${g.id === active ? "selected" : ""}" ${g.id === active ? 'aria-current="page"' : ""}>${bindValue(g.name)}</a>`,
        )
        .join("") ||
      `<p class="meta">${t("참여한 그룹이 없습니다.", "No groups yet.")}</p>`
    }</nav><div class="side-foot"><details class="account-menu" id="account-menu"><summary aria-label="${t("계정 메뉴", "Account menu")}"><span class="account-avatar" aria-hidden="true">${bindValue(Array.from(state.user.name)[0])}</span><span>${bindValue(state.user.name)}</span></summary><nav aria-label="${t("계정 설정", "Account settings")}"><a href="#presets">${t("내 시간표", "My schedule")}</a><a href="#account/password">${t("비밀번호 변경", "Change password")}</a><a href="#account/delete">${t("회원 탈퇴", "Delete account")}</a>${button(state.workspace.demo ? t("체험 종료", "End demo") : t("로그아웃", "Log out"), "logout", "", "ghost")}</nav></details></div></aside><div class="main-shell"><header class="topbar"><button type="button" data-action="menu" class="icon-button menu-button" aria-label="${t("그룹 목록 열기", "Open group menu")}" aria-expanded="${matchMedia("(max-width:760px)").matches ? state.mobileOpen : !state.collapsed}" aria-controls="group-sidebar"><img src="/images/material/left_panel_open.svg" width="24" height="24" alt=""><span>${t("그룹 목록", "Groups")}</span></button><a class="brand mobile-brand" href="#groups">MOA</a><span class="grow breadcrumb">${bindValue(breadcrumb)}</span>${languagePicker()}</header>${toolbar ? `<div class="meeting-toolbar">${toolbar}</div>` : ""}<main id="main" class="page" tabindex="-1">${content}</main>${state.workspace.demo ? `<footer class="demo-session-note">${t("임시 체험 · 새로고침 시 유지 · 30분 미사용 또는 2시간 후 종료", "Temporary demo · Refresh keeps changes · Ends after 30 minutes idle or 2 hours")}</footer>` : ""}</div></div>`,
  );
  observeActionArea();
  const datePicker = $(".date-picker"),
    activeDate = $(".date-picker .active");
  if (datePicker && activeDate && matchMedia("(max-width:760px)").matches)
    datePicker.scrollLeft +=
      activeDate.getBoundingClientRect().left -
      datePicker.getBoundingClientRect().left -
      (datePicker.clientWidth - activeDate.clientWidth) / 2;
  toolbarObserver?.disconnect();
  const bar = $(".meeting-toolbar");
  if (bar) {
    const update = () =>
      document.documentElement.style.setProperty(
        "--meeting-toolbar-height",
        `${bar.getBoundingClientRect().height + 8}px`,
      );
    update();
    toolbarObserver = new ResizeObserver(update);
    toolbarObserver.observe(bar);
  }
}

function setMobileMenu(open) {
  state.mobileOpen = open;
  $(".layout")?.classList.toggle("mobile-open", open);
  if ($(".main-shell")) $(".main-shell").inert = open;
  $(".menu-button")?.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("menu-open", open);
  if (open) $(".sidebar a")?.focus();
  else $(".menu-button")?.focus();
}
document.addEventListener("click", (ev) => {
  const menu = $("#account-menu");
  if (menu?.open && !menu.contains(ev.target)) menu.open = false;
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && $("#account-menu")?.open) {
    $("#account-menu").open = false;
    $("#account-menu summary").focus();
    if (!state.mobileOpen) return;
  }
  if (!state.mobileOpen) return;
  if (ev.key === "Escape") {
    ev.preventDefault();
    setMobileMenu(false);
  }
  if (ev.key === "Tab") {
    const items = [
      ...document.querySelectorAll(
        ".sidebar a, .sidebar summary, .sidebar button:not(:disabled)",
      ),
    ].filter((el) => el.getClientRects().length);
    const first = items[0],
      last = items.at(-1);
    if (ev.shiftKey && document.activeElement === first) {
      ev.preventDefault();
      last.focus();
    } else if (!ev.shiftKey && document.activeElement === last) {
      ev.preventDefault();
      first.focus();
    }
  }
});
matchMedia("(max-width:760px)").addEventListener("change", (ev) => {
  applyMobileScheduleView();
  if (state.mobileOpen) setMobileMenu(false);
  $(".menu-button")?.setAttribute(
    "aria-expanded",
    String(ev.matches ? state.mobileOpen : !state.collapsed),
  );
});

async function loadAuthInvitation(token, target) {
  try {
    const invite = await api(`/invites/${encodeURIComponent(token)}/summary`);
    if (
      !target.isConnected ||
      state.user ||
      location.hash.split("/")[1] !== token
    )
      return;
    render(
      target,
      `<p class="meta">${invite.scope === "project" ? t("그룹 초대", "Group invitation") : t("약속 초대", "Meeting invitation")}</p><strong>${bindValue(invite.name)}</strong>${invite.scope === "meeting" ? `<p>${bindValue(invite.group_name)}</p>` : ""}<p class="meta">${invite.closed ? t("새 참여자 모집이 마감된 약속입니다.", "This meeting is closed to new participants.") : t("로그인 후 참여 범위를 확인하고 초대를 수락하세요. 로그인만으로 가입되지는 않습니다.", "After signing in, review access and accept the invitation. Signing in alone does not join the group.")}</p>`,
    );
  } catch (error) {
    if (target.isConnected && !state.user) target.textContent = error.message;
  }
}
function googleAuthSection(id) {
  return `<div id="${id}" class="google-auth-button"></div><p id="${id}-status" class="meta google-auth-status" role="status" aria-live="polite"></p><button type="button" id="${id}-retry" class="link" hidden>${t("Google 로그인 다시 불러오기", "Reload Google sign-in")}</button>`;
}
function mountGoogleAuth(id, clientId, isCurrent, onCredential) {
  return window.MoaGoogle.mount({
    container: $(`#${id}`),
    status: $(`#${id}-status`),
    retry: $(`#${id}-retry`),
    clientId,
    language,
    isCurrent,
    onCredential,
    messages: {
      loading: t("Google 로그인을 불러오는 중…", "Loading Google sign-in…"),
      verifying: t(
        "Google 계정을 확인하는 중…",
        "Verifying your Google account…",
      ),
      invalid: t(
        "Google 계정을 다시 선택하세요.",
        "Select your Google account again.",
      ),
      unavailable: t(
        "Google 로그인을 불러오지 못했습니다. 다시 시도하거나 이메일로 로그인하세요.",
        "Could not load Google sign-in. Retry or sign in with email.",
      ),
    },
  });
}
function login(register = state.register) {
  const googleClientId = window.APP_CONFIG?.googleOauthClientId;
  const inviteToken = location.hash.startsWith("#join/")
    ? location.hash.split("/")[1]
    : null;
  state.mobileOpen = false;
  document.body.classList.remove("menu-open");
  state.register = register;
  applyLanguage();
  render(
    app,
    `<main id="main" class="auth-shell"><header class="auth-top"><a class="brand" href="#home">MOA</a>${languagePicker()}</header><div class="login"><h1>${register ? t("계정 만들기", "Create an account") : t("약속 시간과 장소 정하기", "Find a time. Choose a place.")}</h1>${inviteToken ? `<section class="auth-invitation" id="auth-invitation" aria-live="polite">${t("받은 초대를 확인하고 있습니다. 로그인 후 참여 범위를 확인하세요.", "Checking your invitation. Review access after signing in.")}</section>` : `<p class="muted">${t("약속 링크를 공유하고 가능한 시간을 모으세요.", "Share a meeting link and collect everyone’s availability.")}</p>`}<form>${register ? field(t("이름", "Name"), "name", "", "text", 'required maxlength="50" autocomplete="name"') : ""}${field(t("이메일", "Email"), "email", "", "email", 'required autocomplete="email"')}${authPasswordField(register)}${errorHtml}<button type="submit" class="primary">${register ? t("회원가입", "Sign up") : t("로그인", "Log in")}</button></form>${googleClientId ? `<section class="google-auth"><p class="auth-divider">${t("또는 소셜 계정으로 로그인", "Or sign in with a social account")}</p>${googleAuthSection("google-login")}</section>` : ""}<div class="switch">${button(register ? t("이미 계정이 있나요? 로그인", "Already registered? Log in") : t("처음 오셨나요? 회원가입", "New here? Sign up"), "auth-switch", "", "link")}</div><div class="demo">${button(t("데모 둘러보기", "Explore the demo"), "demo-login")}<p class="meta tight">${t("가입 없이 나만의 예시 공간에서 체험하세요. 변경 내용은 체험 종료·만료 시 삭제됩니다.", "Try your own sample workspace without signing up. Changes are deleted when the demo ends or expires.")}</p></div></div></main>`,
  );
  observeActionArea();
  if (googleClientId) {
    const authShell = $(".auth-shell");
    mountGoogleAuth(
      "google-login",
      googleClientId,
      () => !state.user,
      async (credential) => {
        authShell.inert = true;
        try {
          const result = await api("/login/google", "POST", { credential });
          await refresh();
          state.user = result.user;
          await route();
        } finally {
          authShell.inert = false;
        }
      },
    );
  }
  if (inviteToken) loadAuthInvitation(inviteToken, $("#auth-invitation"));
  bindForm($("form"), async (v) => {
    const authShell = $(".auth-shell");
    authShell.inert = true;
    try {
      if (register) await api("/register", "POST", v);
      await signIn(v.email, v.password);
    } finally {
      authShell.inert = false;
    }
  }, register ? t("가입 중…", "Signing up…") : t("로그인 중…", "Signing in…"));
}
async function signIn(email, password) {
  state.user = (await api("/login", "POST", { email, password })).user;
  await refresh();
  await route();
}
function groupProgress(group) {
  const meetings = state.workspace.meetings.filter(
    (m) => m.project_id === group.id,
  );
  const counts = ["collecting", "origins", "confirmed"]
    .map((status) => [
      status,
      meetings.filter((m) => m.status === status).length,
    ])
    .filter(([, count]) => count);
  return `<span class="group-progress">${counts.length ? counts.map(([status, count]) => `<span data-status="${status}">${statusLabel(status)} ${count}</span>`).join("") : `<span>${t("약속 없음", "No meetings")}</span>`}</span>`;
}
function projectsView() {
  const ps = sidebarGroups();
  shell(
    `<header class="page-heading"><div><h1>${ps.length ? t("내 그룹", "My groups") : t("첫 그룹을 만들어 보세요", "Create your first group")}</h1><p class="lead">${t("그룹에서 약속을 만들고 자료 링크를 공유하세요.", "Create meetings and share resource links with your group.")}</p></div>${button(t("새 그룹 만들기", "Create a group"), "new-project", "", "primary")}</header><section class="panel group-directory"><div class="section-heading"><h2>${t("참여 중인 그룹", "Your groups")}</h2><span class="meta">${ps.length}</span></div><div class="list">${ps.map((p) => `<a class="list-row directory-row" href="#group/${p.id}"><span class="group-monogram" aria-hidden="true">${bindValue(Array.from(p.name)[0] || "M")}</span><div class="grow directory-copy"><strong>${bindValue(p.name)}</strong>${groupProgress(p)}<small class="group-description-preview">${bindValue(p.description || t("약속과 공통 자료 보기", "Meetings and shared resources"))}</small></div><span class="row-arrow" aria-hidden="true">›</span></a>`).join("") || `<p class="empty">${t("그룹을 만들거나 초대받은 URL로 참여하세요.", "Create a group or join using an invitation link.")}</p>`}</div></section><div class="invite-prompt"><div><strong>${t("초대를 받으셨나요?", "Have an invitation?")}</strong><p class="meta">${t("공유받은 초대 링크를 입력하세요.", "Enter the invitation link shared with you.")}</p></div>${button(t("초대 URL로 참여", "Join with a link"), "join")}</div>`,
  );
}
function projectFields(p = {}) {
  return `${field(t("그룹 이름 *", "Group name *"), "name", p.name || "", "text", 'required maxlength="80"')}<label class="field">${t("설명 (선택)", "Description (optional)")}<textarea name="description" maxlength="500">${bindValue(p.description || "")}</textarea></label>`;
}
function newGroupView() {
  shell(
    `<h1>${t("새 그룹 만들기", "Create a group")}</h1><form class="panel form-panel stack spaced" id="project-form">${projectFields()}${errorHtml}<div class="row"><button class="primary" type="submit">${t("그룹 만들기", "Create group")}</button><a href="#groups">${t("취소", "Cancel")}</a></div></form>`,
  );
  bindForm($("#project-form"), async (v) => {
    const r = await api("/projects", "POST", v);
    await refresh();
    nav(`#group/${r.id}`);
  });
}
function meetingFields(m = {}) {
  return `${field(t("약속 이름 *", "Meeting name *"), "name", m.name || "", "text", 'required maxlength="80"')}<div class="fields">${field(t("시작일 *", "Start date *"), "start_date", m.start_date || todayPlus(1), "date", "required")}${field(t("종료일 *", "End date *"), "end_date", m.end_date || todayPlus(7), "date", "required")}${field(t("시작 시간 *", "Start time *"), "day_start", inputTime(m.day_start ?? 540), "time", 'required step="1800"')}${field(t("종료 시간 *", "End time *"), "day_end", inputTime(m.day_end ?? 1260), "time", 'required step="1800"')}</div>`;
}
const meetingData = (v) => ({
  ...v,
  day_start: mins(v.day_start),
  day_end: endMins(v.day_end),
});
async function newMeetingView(pid, version) {
  if (!state.workspace.projects.length) {
    newGroupView();
    return;
  }
  const selectedProject = pid || state.workspace.projects[0].id;
  const projectDetails = await api(`/projects/${selectedProject}`);
  if (version !== state.routeVersion) return;
  shell(
    `<h1>${t("새 약속 만들기", "Create a meeting")}</h1><p class="meta tight">${t("후보 날짜와 하루 시간 범위를 정하세요.", "Choose candidate dates and a daily time window.")}</p><form class="panel form-panel stack spaced" id="meeting-form">${select(
      t("그룹 *", "Group *"),
      "project_id",
      state.workspace.projects.map((p) => [p.id, p.name]),
      pid,
    )}${meetingFields()}<fieldset class="meeting-member-picker"><legend>${t("참여자", "Participants")}</legend><p class="meta">${t("그룹 멤버 중 선택하세요. 나는 자동으로 포함됩니다. 시간 확정 뒤 인원이 바뀌면 시간을 다시 조율해야 합니다.", "Choose group members. You are always included. Changing participants after the time is set restarts coordination.")}</p><div id="meeting-member-options"></div></fieldset>${timezoneNote()}<p class="retention-warning">${t("확정된 시간·장소와 응답·기록은 약속 종료 7일 후 삭제됩니다. 시간이 미확정이면 후보 종료일 자정(KST)부터 7일 후 삭제됩니다.", "Confirmed details, responses and history are deleted 7 days after the meeting ends. Before time confirmation, retention ends 7 days after the final candidate day ends (KST).")}</p>${errorHtml}<div class="row"><button class="primary" type="submit">${t("약속 만들기", "Create meeting")}</button><a href="#groups">${t("취소", "Cancel")}</a></div></form>`,
  );
  const memberOptions = $("#meeting-member-options");
  function showMembers(members) {
    memberOptions.replaceChildren();
    for (const member of members) {
      if (member.id === state.user.id) continue;
      const label = document.createElement("label");
      label.className = "meeting-member-choice";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = "member_ids";
      input.value = String(member.id);
      input.checked = true;
      const name = document.createElement("span");
      name.textContent = member.name;
      label.append(input, name);
      memberOptions.append(label);
    }
  }
  showMembers(projectDetails.members);
  $("#meeting-form [name=project_id]").addEventListener("change", async (event) => {
    const id = event.target.value;
    const submit = $("#meeting-form button[type=submit]");
    submit.disabled = true;
    memberOptions.replaceChildren();
    try {
      const details = await api(`/projects/${id}`);
      if (event.target.value === id && memberOptions.isConnected) {
        showMembers(details.members);
        submit.disabled = false;
      }
    } catch (err) {
      if (memberOptions.isConnected) memberOptions.textContent = err.message;
    }
  });
  bindForm($("#meeting-form"), async (v, form) => {
    const r = await api(
      `/projects/${v.project_id}/meetings`,
      "POST",
      {...meetingData(v), member_ids: [...form.querySelectorAll("[name=member_ids]:checked")].map((el) => Number(el.value))},
    );
    await refresh();
    nav(`#meeting/${r.id}`, true);
  });
}
let currentLinks = [];
function shortcutHost(link) {
  try {
    return new URL(link.url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
function shortcutIcon(link) {
  const host = shortcutHost(link);
  const domain = (d) => host === d || host.endsWith("." + d);
  const name =
    domain("notion.so") || domain("notion.site")
      ? "notion"
      : host === "meet.google.com"
        ? "meet"
        : domain("github.com")
          ? "github"
          : host === "drive.google.com" || host === "docs.google.com"
            ? "drive"
            : null;
  return `<span class="shortcut-icon-box" aria-hidden="true">${
    name
      ? `<img class="service-icon" src="/images/services/${name}.${name === "meet" ? "png" : "ico"}" width="20" height="20" alt="">`
      : `<span class="service-icon service-icon-generic">${bindValue(Array.from(host)[0]?.toUpperCase() || "↗")}</span>`
  }</span>`;
}
function shortcutContent(link) {
  return `${shortcutIcon(link)}<span class="shortcut-copy"><strong class="shortcut-title">${bindValue(link.title)}</strong><small class="shortcut-domain">${bindValue(shortcutHost(link))}</small>${link.description ? `<small class="shortcut-description">${bindValue(link.description)}</small>` : ""}</span>`;
}
function memberAvatar(user) {
  return `<span class="member-avatar" aria-hidden="true">${bindValue(Array.from(user.name || "?")[0])}</span>`;
}
function linksMarkup(links, scope, id, owner, title) {
  return `<section class="link-section"><div class="between"><h2>${bindValue(title)}</h2>${button(t("바로가기 추가", "Add shortcut"), "add-link", `data-scope="${scope}" data-id="${id}"`, "small")}</div><div class="list tight">${links.map((s) => `<div class="list-row shortcut-row"><a class="shortcut-main" href="${bindValue(s.url)}" target="_blank" rel="noopener noreferrer">${shortcutContent(s)}</a>${owner ? `<div class="actions shortcut-actions">${button(t("편집", "Edit"), "edit-link", `data-id="${s.id}"`, "ghost small")}${button(t("삭제", "Delete"), "delete-link", `data-id="${s.id}"`, "ghost small")}</div>` : ""}</div>`).join("") || `<p class="meta">${t("등록된 바로가기가 없습니다.", "No shortcuts yet.")}</p>`}</div></section>`;
}
function stats(items) {
  return `<div class="stats spaced">${items.map(([label, value, note]) => `<div class="stat"><p class="meta">${bindValue(label)}</p><strong>${bindValue(value)}</strong><p class="meta">${bindValue(note)}</p></div>`).join("")}</div>`;
}
function miniCalendar(meetings) {
  const monthDate = meetings[0]?.confirmed_date || todayPlus(0);
  const [year, month] = monthDate.split("-").map(Number);
  const firstDay = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const byDate = new Map();
  for (const meeting of meetings) if (!byDate.has(meeting.confirmed_date)) byDate.set(meeting.confirmed_date, meeting);
  const title = new Intl.DateTimeFormat(language === "en" ? "en" : "ko", {year: "numeric", month: "long", timeZone: "UTC"}).format(new Date(Date.UTC(year, month - 1, 1)));
  const weekdays = language === "en" ? ["S", "M", "T", "W", "T", "F", "S"] : ["일", "월", "화", "수", "목", "금", "토"];
  return `<section class="mini-calendar" aria-label="${t("예정된 약속 달력", "Upcoming meeting calendar")}"><h3>${title}</h3><div class="mini-calendar-grid">${weekdays.map((day) => `<span class="mini-weekday">${day}</span>`).join("")}${Array.from({length: firstDay}, () => `<span aria-hidden="true"></span>`).join("")}${Array.from({length: lastDay}, (_, index) => {const day = index + 1, date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, meeting = byDate.get(date);return meeting ? `<a class="mini-day has-meeting" href="#meeting/${meeting.id}" aria-label="${bindValue(`${date} · ${meeting.name}`)}">${day}<span aria-hidden="true"></span></a>` : `<span class="mini-day">${day}</span>`}).join("")}</div>${meetings.length ? `<p>${t("점 표시: 확정된 약속", "Dot: confirmed meeting")}</p>` : ""}</section>`;
}
function workspaceMeetingRow(m, nearest = false) {
  const needsResponse = m.joined && ((m.status === "collecting" && !m.my_response_submitted) || (m.status === "origins" && m.place_helper_active && !m.my_origin_submitted));
  const responseLabel = needsResponse ? (m.status === "collecting" ? t("시간 응답 필요", "Time response needed") : t("출발 지역 응답 필요", "Departure area needed")) : statusLabel(m.status);
  const responseProgress = (value, total, label, pendingLabel) => `<div class="meeting-response-mini"><progress max="${total || 1}" value="${value || 0}" aria-label="${label}"></progress><small>${pendingLabel}</small></div>`;
  const timeProgress = responseProgress(m.response_count, m.member_count, t("시간 응답 진행", "Time responses"), t(`미응답 ${Math.max(0, m.member_count - m.response_count)}명`, `${Math.max(0, m.member_count - m.response_count)} awaiting response`));
  const originProgress = responseProgress(m.helper_origin_count, m.member_count, t("출발지 입력 진행", "Departure responses"), t(`출발지 미입력 ${Math.max(0, m.member_count - m.helper_origin_count)}명`, `${Math.max(0, m.member_count - m.helper_origin_count)} departure points pending`));
  return `${m.joined ? `<a class="list-row meeting-list-row open-meeting" href="#meeting/${m.id}" aria-label="${bindValue(t(`${m.name} 열기`, `Open ${m.name}`))}">` : '<div class="list-row meeting-list-row">'}<div class="grow">${nearest ? `<span class="nearest-label">${t("가장 가까운 약속", "Next meeting")}</span>` : ""}<div class="meeting-row-heading"><strong>${bindValue(m.name)}</strong></div>${m.status === "confirmed" ? "" : `<span class="meeting-status${needsResponse ? " response-needed" : ""}">${responseLabel}</span>`}${m.status === "collecting" ? timeProgress : `<small class="meeting-time">${m.confirmed_date ? bindValue(timeText(m)) : ""}${m.place_name ? ` · ${bindValue(m.place_name)}` : ""}</small>`}${m.status === "origins" && m.place_helper_active ? originProgress : ""}</div>${m.joined ? '<span class="row-arrow" aria-hidden="true">›</span></a>' : button(t("참여하기", "Join meeting"), "join-meeting", `data-id="${m.id}" ${m.status !== "collecting" ? "disabled" : ""}`) + "</div>"}`;
}

async function projectView(id, v) {
  const p = await api(`/projects/${id}`);
  if (v !== state.routeVersion) return;
  state.project = p;
  currentLinks = p.shortcuts;
  const own = p.owner_id === state.user.id;
  const upcoming = p.meetings
    .filter(
      (m) =>
        m.status === "confirmed" &&
        m.confirmed_date &&
        Date.parse(`${m.confirmed_date}T00:00:00+09:00`) +
          m.confirmed_end * 60000 >=
          Date.now(),
    )
    .sort(
      (a, b) =>
        a.confirmed_date.localeCompare(b.confirmed_date) ||
        a.confirmed_start - b.confirmed_start,
    );
  const pending = p.meetings.filter((m) => m.status === "collecting");
  const choosingPlace = p.meetings.filter((m) => m.status === "origins");
  const nearestMeeting = upcoming[0];
  const laterMeetings = upcoming.slice(1);
  const past = p.meetings.filter(
    (m) =>
      m.status === "confirmed" && m.confirmed_date && !upcoming.includes(m),
  ).sort((a, b) => b.confirmed_date.localeCompare(a.confirmed_date) || b.confirmed_start - a.confirmed_start);
  shell(
    `<article class="work-surface group-workspace"><header class="group-workspace-heading"><div><div class="resource-title"><h1>${bindValue(p.name)}</h1>${inviteButton("project", p.id)}</div><details class="group-members-disclosure"><summary aria-label="${t(`참여자 ${p.members.length}명 보기`, `Show ${p.members.length} participants`)}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3.5 19v-2a5.5 5.5 0 0 1 11 0v2M17 5.5a3 3 0 0 1 0 5.5M18 13.5a5 5 0 0 1 2.5 4.5v1"/></svg><span>${p.members.length}</span></summary><div class="group-members-popover"><h2>${t("참여자", "Participants")}</h2><ul class="people-list">${p.members.map((u) => `<li><span class="member-identity">${memberAvatar(u)}<span>${bindValue(u.name)}</span></span>${u.id === p.owner_id ? `<small>${t("방장", "Host")}</small>` : ""}</li>`).join("")}</ul>${button(t("참여자 관리", "Manage participants"), "members", 'data-scope="project"', "ghost small")}</div></details>${p.description ? `<p class="group-description">${bindValue(p.description)}</p>` : ""}</div><div class="group-heading-actions">${button(t("새 약속 만들기", "Create meeting"), "new-meeting", `data-id="${p.id}"`, "primary")}${own ? button(t("그룹 편집", "Edit group"), "edit-project", "", "ghost small") : ""}</div></header><div class="workspace-columns"><section class="meeting-list">${choosingPlace.length || pending.length ? `<section class="active-meetings"><div class="section-heading"><h2>${t("지금 정하는 약속", "Meetings in progress")}</h2><span class="meta">${choosingPlace.length + pending.length}</span></div>${choosingPlace.length ? `<div class="place-pending"><div class="list">${choosingPlace.map((m) => workspaceMeetingRow(m)).join("")}</div></div>` : ""}${pending.length ? `<div class="time-pending"><div class="list">${pending.map((m) => workspaceMeetingRow(m)).join("")}</div></div>` : ""}</section>` : ""}<section class="upcoming-meetings"><div class="section-heading"><h2>${t("다가오는 약속", "Upcoming meetings")} <span class="meta">${upcoming.length}</span></h2></div><div class="upcoming-content"><div class="upcoming-list">${nearestMeeting ? `<div class="next-meeting">${workspaceMeetingRow(nearestMeeting, true)}</div>` : `<p class="empty">${t("다가오는 약속 없음", "No upcoming meetings")}</p>`}${laterMeetings.length ? `<div class="list later-meetings">${laterMeetings.map((m) => workspaceMeetingRow(m)).join("")}</div>` : ""}</div>${miniCalendar(upcoming)}</div></section>${past.length ? `<details class="past-meetings spaced"><summary>${t("지난 약속", "Past meetings")} · ${past.length}</summary>${past.map((m) => workspaceMeetingRow(m)).join("")}</details>` : ""}</section></div><section class="workspace-resources group-resources"><div class="between"><h2>${t("공통 바로가기", "Shared shortcuts")}</h2>${button(t("추가", "Add"), "add-link", `data-scope="project" data-id="${p.id}"`, "ghost small")}</div><div class="workspace-shortcuts">${p.shortcuts.map((link) => `<a class="shortcut-main" href="${bindValue(link.url)}" target="_blank" rel="noopener noreferrer">${shortcutContent(link)}</a>`).join("") || `<p class="meta">${t("등록된 바로가기가 없습니다.", "No shortcuts yet.")}</p>`}</div><a class="subtle-link" href="#group-links/${p.id}">${t("바로가기 관리", "Manage shortcuts")}</a></section>${own ? "" : `<div class="group-footer">${button(t("그룹 탈퇴", "Leave group"), "leave", `data-scope="project" data-id="${p.id}"`, "ghost danger small")}</div>`}</article>`,
    p.name,
  );
}
function linkDialog(scope, id, item) {
  state.linkEditor = { scope, id, item, back: location.hash };
  nav("#link-edit");
}
function linkEditorView() {
  const r = state.linkEditor;
  if (!r) {
    projectsView();
    return;
  }
  const { scope, id, item: s } = r;
  const group = sidebarGroups().find((g) => g.id === Number(id));
  const scopeLabel =
    scope === "project"
      ? `${group?.name || t("그룹", "Group")} · ${t("공통", "Shared")}`
      : `${state.meeting?.name || t("약속", "Meeting")} · ${t("약속 전용", "Meeting only")}`;
  shell(
    `<h1>${s ? t("바로가기 수정", "Edit shortcut") : t("바로가기 등록", "Add shortcut")}</h1><form id="link-form" class="form-panel stack spaced"><p class="meta">${t("저장 범위", "Save to")}</p><strong>${bindValue(scopeLabel)}</strong><p class="meta">${t("외부 문서의 접근 권한은 해당 서비스에서 관리합니다.", "Access to the external document is managed by its service.")}</p><p class="meta">${t("서비스 종류와 관계없이 HTTPS 링크를 등록할 수 있습니다.", "Add any HTTPS link, regardless of service.")}</p>${field(t("링크 이름 *", "Link name *"), "title", s?.title || "", "text", 'required maxlength="80"')}${field("URL *", "url", s?.url || "", "url", 'required maxlength="2000" placeholder="https://"')}${field(t("설명 (선택)", "Description (optional)"), "description", s?.description || "", "text", 'maxlength="300"')}${errorHtml}<div class="row"><button class="primary" type="submit">${t("저장", "Save")}</button><a href="${bindValue(r.back)}">${t("취소", "Cancel")}</a></div></form>`,
  );
  bindForm($("#link-form"), async (v) => {
    await api(s ? `/shortcuts/${s.id}` : "/shortcuts", s ? "PATCH" : "POST", {
      ...v,
      scope,
      scope_id: Number(id),
    });
    nav(r.back);
  });
}

function invitationQr(link) {
  try {
    const qr = qrcode(0, "M");
    qr.addData(link);
    qr.make();
    const svg = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(
      location.hostname,
    );
    return `<figure class="invite-qr"><div class="invite-qr-code" role="img" aria-label="${t("초대 링크 QR 코드", "Invitation QR code")}">${svg}</div><figcaption>${local ? t("로컬 데모 주소입니다. 휴대폰 참여에는 접속 가능한 배포 주소가 필요합니다.", "This is a local demo address. Phone access requires a reachable deployment URL.") : t("카메라로 스캔해 초대 화면을 여세요.", "Scan with your camera to open the invitation.")}</figcaption><a download="moa-invitation.svg" href="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}">${t("QR 저장", "Save QR")}</a></figure>`;
  } catch {
    return `<p class="meta" role="status">${t("QR을 표시하지 못했습니다. 위 초대 URL을 복사해 공유하세요.", "QR unavailable. Copy and share the invitation URL above.")}</p>`;
  }
}
async function invite(scope, id, regenerate = false) {
  const r = await api("/invites", "POST", { scope, id, regenerate });
  const reissueButton = r.can_reissue
    ? button(
        t("링크 재발급", "Reissue link"),
        "reissue",
        `data-scope="${scope}" data-id="${id}" ${r.reissues >= 5 ? "disabled" : ""}`,
        "ghost",
      )
    : "";
  if (!r.token) {
    render(
      dialog,
      `<h2 id="dialog-title">${t("초대 링크 갱신 필요", "Invitation needs reissuing")}</h2><p class="spaced">${t("만료되었거나 이전 버전에서 만든 링크입니다. 방장이 재발급하면 다시 공유할 수 있습니다.", "This invitation expired or came from the previous version. The host can reissue it to share a new link.")}</p><p class="meta tight">${t("재발급", "Reissues")} ${r.reissues}/5</p><div class="buttons">${reissueButton}${button(t("닫기", "Close"), "close")}</div>`,
    );
    dialog.showModal();
    return;
  }
  const link = `${location.origin}/#join/${r.token}`;
  modal(
    t("URL 공유", "Share link"),
    `${field(t("초대 URL", "Invitation link"), "link", link, "text", "readonly")}<p class="meta">${t("유효 기간", "Valid until")}: ${timestamp(r.expires_at)} · ${t("재발급", "Reissues")} ${r.reissues}/5</p>${invitationQr(link)}<p class="note">${scope === "meeting" ? t("그룹 멤버는 이 약속에 참여합니다. 그룹 밖 사람은 그룹 가입과 약속 참여를 함께 확인합니다.", "Group members join this meeting. Non-members confirm joining both the group and meeting.") : t("그룹 공통 자료에 접근합니다. 약속 참여는 별도입니다.", "This link grants access to group resources. Join meetings separately.")}</p>${reissueButton}`,
    async () => {
      try {
        await navigator.clipboard.writeText(link);
        toast(t("URL을 복사했습니다.", "Link copied."));
      } catch {
        throw new Error(
          t(
            "자동 복사가 불가능합니다. 위 URL을 선택해 직접 복사하세요.",
            "Automatic copy is unavailable. Select and copy the link above.",
          ),
        );
      }
    },
    t("URL 복사", "Copy link"),
  );
}
function joinDialog() {
  modal(
    t("초대 URL로 참여", "Join with a link"),
    field(
      t("초대 URL 또는 코드", "Invitation URL or code"),
      "token",
      "",
      "text",
      "required",
    ),
    async (v) => {
      const token = v.token.includes("#join/")
        ? v.token.split("#join/")[1]
        : v.token;
      nav(`#join/${encodeURIComponent(token)}`);
    },
    t("참여하기", "Join"),
  );
}
function membersDialog(scope) {
  if (scope === "meeting") {
    state.tab = "members";
    route();
  } else nav(`#group-members/${state.project.id}`);
}
function attendanceMarkup(m) {
  if (m.status === "collecting") return "";
  const absent = !!m.members.find((u) => u.id === state.user.id)?.absent;
  const count = m.members.filter((u) => !u.absent).length;
  return `<section class="panel spaced attendance-summary"><h3>${t("참여 현황", "Attendance")}</h3><p class="spaced">${bindValue(t(`참여 ${count}명 · 불참 ${m.members.length - count}명`, `${count} attending · ${m.members.length - count} not attending`))}</p><p class="meta">${absent ? t("불참으로 표시했습니다. 그룹 가입과 확정 시간·장소는 유지됩니다.", "You are marked as not attending. Group membership and confirmed details remain.") : t("불참을 선택해도 그룹에서 탈퇴하지 않으며 정해진 시간·장소는 유지됩니다.", "Declining does not leave the group or change the set time and place.")}</p><div class="row spaced">${button(absent ? t("불참 취소", "Restore attendance") : t("약속 불참", "Decline meeting"), "attendance", `data-attending="${absent}"`)}</div></section>`;
}
function membersMarkup(r, scope) {
  const owner = scope === "project" ? r.owner_id : r.host_id,
    own = owner === state.user.id;
  return `<header class="task-heading"><h1>${t("참여자", "Participants")}</h1><p class="meta tight">${bindValue(r.name)} · ${r.members.length}${t("명", " people")}</p></header><div class="list members-list">${r.members.map((u) => `<div class="list-row"><div class="member-identity">${memberAvatar(u)}<span class="member-name"><strong>${bindValue(u.name)}</strong><small>${u.id === owner ? t("방장", "Host") : t("참여자", "Participant")}${scope === "meeting" ? ` · ${u.absent ? t("불참", "Not attending") : t("참여", "Attending")}` : ""}</small></span></div>${own && u.id !== owner ? button(t("내보내기", "Remove"), "remove-member", `data-scope="${scope}" data-id="${r.id}" data-user="${u.id}"`, "ghost danger") : ""}</div>`).join("")}</div>${r.excluded?.length ? `<h3 class="spaced">${t("내보낸 참여자", "Removed participants")}</h3>${r.excluded.map((u) => `<div class="list-row">${bindValue(u.name)}${button(t("재참여 허용", "Allow rejoin"), "restore-member", `data-scope="${scope}" data-id="${r.id}" data-user="${u.id}"`)}</div>`).join("")}` : ""}${scope === "meeting" ? attendanceMarkup(r) : ""}<div class="row member-actions">${own && r.members.length > 1 ? button(t("방장 넘기기", "Transfer hosting"), "transfer-host", `data-scope="${scope}" data-id="${r.id}"`) : ""}${!own && (scope === "project" || r.status === "collecting") ? button(t("탈퇴", "Leave"), "leave", `data-scope="${scope}" data-id="${r.id}"`, "ghost danger") : ""}${scope === "meeting" ? button(t("약속으로", "Back to meeting"), "tab", 'data-tab="overview"') : `<a class="button-link secondary" href="#group/${r.id}">${t("그룹으로", "Back to group")}</a>`}</div><p class="meta spaced">${t("방장은 다른 참여자에게 권한을 넘긴 후 탈퇴할 수 있습니다.", "Hosts can leave after transferring their role to another participant.")}</p>`;
}
async function groupSubView(id, kind, v) {
  const p = await api(`/projects/${id}`);
  if (v !== state.routeVersion) return;
  state.project = p;
  currentLinks = p.shortcuts;
  shell(
    `<div class="resource-title"><a class="meeting-context-title" href="#group/${p.id}">${bindValue(p.name)}</a></div>` +
      (kind === "members"
        ? membersMarkup(p, "project")
        : `<h1>${t("공통 바로가기", "Shared shortcuts")}</h1><p class="meta tight">${bindValue(p.name)}</p>${linksMarkup(p.shortcuts, "project", p.id, p.owner_id === state.user.id, t("그룹 자료", "Group resources"))}<a href="#group/${p.id}">${t("그룹으로", "Back to group")}</a>`),
    p.name,
  );
}

function applyMobileScheduleView() {
  const surface = $(".timetable-surface");
  if (!surface) return;
  surface.dataset.mobileView = state.mobileScheduleView;
  surface
    .querySelectorAll("[data-action=schedule-view]")
    .forEach((el) =>
      el.setAttribute(
        "aria-pressed",
        String(el.dataset.view === state.mobileScheduleView),
      ),
    );
  if (
    matchMedia("(max-width:760px)").matches &&
    state.mobileScheduleView === "list" &&
    $(".schedule-list")
  )
    $(".schedule-list").open = true;
}
function scheduleColor(title) {
  let hash = 0;
  for (const char of title.trim().normalize())
    hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash % 6;
}
// Partition overlapping intervals so every event remains selectable.
function scheduleLanes(entries) {
  const result = [];
  let group = [],
    ends = [],
    until = -1;
  const flush = () => {
    for (const item of group) result.push({ ...item, lanes: ends.length });
    group = [];
    ends = [];
    until = -1;
  };
  for (const entry of [...entries].sort(
    (a, b) => a.start_min - b.start_min || a.end_min - b.end_min || a.id - b.id,
  )) {
    if (entry.start_min >= until) flush();
    let lane = ends.findIndex((end) => end <= entry.start_min);
    if (lane < 0) lane = ends.length;
    ends[lane] = entry.end_min;
    until = Math.max(until, entry.end_min);
    group.push({ ...entry, lane });
  }
  flush();
  return result;
}
function scheduleWeek(entries) {
  const start = Math.min(
    540,
    ...entries.map((x) => Math.floor(x.start_min / 60) * 60),
  );
  const end = Math.max(
    1080,
    ...entries.map((x) => Math.ceil(x.end_min / 60) * 60),
  );
  const weekend =
    state.scheduleWeekend ||
    entries.some((x) => x.weekday === 0 || x.weekday === 6);
  const days = weekend ? [1, 2, 3, 4, 5, 6, 0] : [1, 2, 3, 4, 5];
  const count = (end - start) / 30;
  return `<div class="schedule-week" style="--week-days:${days.length};--week-hours:${(end - start) / 60}" aria-label="${t("주간 시간표", "Weekly timetable")}"><div class="week-labels"><div class="week-heading" aria-hidden="true"></div><div class="week-axis">${Array.from({ length: (end - start) / 60 }, (_, i) => `<span style="top:${((i * 60) / (end - start)) * 100}%">${String(start / 60 + i).padStart(2, "0")}</span>`).join("")}</div></div>${days
    .map(
      (day) =>
        `<div class="week-day"><div class="week-heading">${dayName(day)}</div><div class="week-column" data-weekday="${day}" data-start="${start}" data-end="${end}" role="group" aria-label="${bindValue(t(`${dayName(day)} 일정`, `${dayName(day)} schedules`))}">${Array.from({ length: count }, (_, i) => `<button type="button" class="week-slot" tabindex="${i === 0 ? 0 : -1}" data-action="add-entry" data-day="${day}" data-minute="${start + i * 30}" aria-label="${bindValue(t(`${dayName(day)} ${hm(start + i * 30)} 일정 추가`, `Add schedule on ${dayName(day)} at ${hm(start + i * 30)}`))}" style="top:${(i / count) * 100}%;height:${100 / count}%"></button>`).join("")}${scheduleLanes(
          entries.filter((x) => x.weekday === day),
        )
          .map(
            (x) =>
              `<button type="button" class="week-event schedule-color-${scheduleColor(x.title)} ${x.end_min - x.start_min === 30 ? "short-event" : ""}" data-action="edit-entry" data-id="${x.id}" aria-label="${bindValue(`${x.title} · ${dayName(day)} ${hm(x.start_min)}–${hm(x.end_min)}${x.place ? ` · ${x.place}` : ""}`)}" title="${bindValue(`${x.title}\n${hm(x.start_min)}–${hm(x.end_min)}${x.place ? `\n${x.place}` : ""}`)}" style="top:${((x.start_min - start) / (end - start)) * 100}%;height:calc(${((x.end_min - x.start_min) / (end - start)) * 100}% - 2px);left:calc(${(x.lane / x.lanes) * 100}% + 1px);width:calc(${100 / x.lanes}% - 2px)"><strong>${bindValue(x.title)}</strong>${x.place ? `<span class="event-place">${bindValue(x.place)}</span>` : ""}<span class="event-time">${hm(x.start_min)}–${hm(x.end_min)}</span></button>`,
          )
          .join(
            "",
          )}<div class="week-selection" hidden aria-hidden="true"></div></div></div>`,
    )
    .join("")}</div>`;
}
async function presetView(v) {
  let ps = await api("/presets");
  if (v !== state.routeVersion) return;
  if (!ps.length) {
    await api("/presets", "POST", { academic_year: new Date().getFullYear(), semester: "2" });
    ps = await api("/presets");
  }
  const p = ps[0];
  state.presets = p ? [p] : [];
  state.presetId = p?.id;
  const entries = p?.entries || [];
  const weekend = entries.some((x) => x.weekday === 0 || x.weekday === 6);
  shell(
    `<header class="page-heading timetable-heading"><div><h1>${t("내 시간표", "My schedule")}</h1><p class="meta tight">${t("매주 반복되는 내 일정", "Your weekly schedule")}</p></div></header>${p ? `<section class="work-surface timetable-surface" data-mobile-view="${state.mobileScheduleView}"><div class="timetable-toolbar"><span class="timetable-toolbar-label">${t("매주 반복", "Repeats weekly")}</span><div class="row timetable-actions">${button(t("일정 추가", "Add schedule"), "add-entry", "", "primary schedule-add")}</div></div><div class="timetable-caption">${entries.length ? button(t("일정 목록 보기", "View schedule list"), "schedule-list", "", "ghost small") : ""}<p class="meta">${t("일정을 누르면 수정할 수 있습니다.", "Select an event to edit it.")}</p><label class="weekend-toggle"><input type="checkbox" id="show-weekend" ${weekend || state.scheduleWeekend ? "checked" : ""} ${weekend ? "disabled" : ""}>${t("주말 표시", "Weekends")}</label></div>${!entries.length ? `<p class="calendar-empty">${t("빈 시간 칸을 누르면 첫 일정을 추가할 수 있습니다.", "Select an empty time slot to add your first event.")}</p>` : ""}<div class="mobile-schedule-mode" role="group" aria-label="${t("시간표 보기 방식", "Timetable view")}">${button(t("일정 목록", "Schedule list"), "schedule-view", 'data-view="list"')}${button(t("주간표", "Week grid"), "schedule-view", 'data-view="week"')}</div>${scheduleWeek(entries)}<p class="timetable-privacy meta">${t("등록한 일정은 바쁜 시간입니다. 일정명과 장소는 나만 볼 수 있습니다.", "Scheduled events are busy times. Only you can see event names and places.")}</p>${entries.length ? `<details class="schedule-list" ${matchMedia("(max-width:760px)").matches && state.mobileScheduleView === "list" ? "open" : ""}><summary>${t("일정 목록", "Schedule list")} · ${entries.length}</summary>${entries.map((x) => `<button type="button" class="schedule-list-row" data-action="edit-entry" data-id="${x.id}"><span class="schedule-dot schedule-color-${scheduleColor(x.title)}" aria-hidden="true"></span><span><strong>${bindValue(x.title)}</strong><small>${dayName(x.weekday)} ${hm(x.start_min)}–${hm(x.end_min)}${x.place ? " · " + bindValue(x.place) : ""}</small></span><span class="schedule-edit-label">${t("편집", "Edit")}</span></button>`).join("")}</details>` : ""}</section><footer class="timetable-footer"><p class="meta">${t("시간표를 바꿔도 제출한 약속 응답은 바뀌지 않습니다.", "Editing your timetable does not change submitted availability.")}</p>${state.returnMeetingId ? `<div class="timetable-return"><span>${bindValue(state.workspace.meetings.find((m) => m.id === state.returnMeetingId)?.name || "")}</span>${button(t("가능한 시간 선택으로 돌아가기", "Back to choosing available times"), "return-availability", "", "secondary")}</div>` : ""}</footer>` : `<section class="work-surface timetable-empty"><h2>${t("내 시간표를 만드세요", "Create your schedule")}</h2><p>${t("반복 일정을 등록해 약속 시간을 고를 때 활용하세요.", "Add recurring events to help choose meeting times.")}</p>${button(t("시간표 만들기", "Create schedule"), "create-schedule", "", "primary")}</section>`}`,
    t("내 시간표", "My schedule"),
  );
  if (!p) return;
  $("#show-weekend").onchange = (ev) => {
    state.scheduleWeekend = ev.target.checked;
    route();
  };
  applyMobileScheduleView();
  bindScheduleGrid();
}
function scheduleDialog(item = {}, initial = {}) {
  const version = state.routeVersion;
  const presetId = state.presetId;
  if (!presetId) return;
  const focusBefore = document.activeElement;
  let savedId = item.id;
  const start = initial.start ?? item.start_min ?? 540;
  const end = initial.end ?? item.end_min ?? Math.min(start + 60, 1440);
  modal(
    item.id ? t("일정 편집", "Edit schedule") : t("일정 추가", "Add schedule"),
    `<input name="id" type="hidden" value="${item.id || ""}">${field(t("일정명 *", "Schedule name *"), "title", item.title || "", "text", 'required maxlength="80" autocomplete="off"')}${select(
      t("요일 *", "Weekday *"),
      "weekday",
      [1, 2, 3, 4, 5, 6, 0].map((d) => [d, dayName(d)]),
      initial.day ?? item.weekday ?? 1,
    )}<div class="fields">${field(t("시작 시간 *", "Start time *"), "start", inputTime(start), "time", 'required step="1800"')}${field(t("종료 시간 *", "End time *"), "end", inputTime(end), "time", 'required step="1800"')}</div>${field(t("장소 (선택)", "Place (optional)"), "place", item.place || "", "text", 'maxlength="150"')}<p class="meta">${t("매주 반복됩니다. 종료 00:00은 그날 자정입니다.", "Repeats weekly. An end time of 00:00 means midnight at the end of the day.")}</p>${item.id ? `${button(t("일정 삭제", "Delete schedule"), "delete-entry", "", "ghost danger small")}<div id="entry-delete-confirm" hidden><p>${t("이 일정을 삭제할까요? 기존 약속 응답은 유지됩니다.", "Delete this event? Existing meeting responses will stay unchanged.")}</p><div class="row">${button(t("유지", "Keep event"), "cancel-delete-entry", "", "small")}${button(t("삭제 확인", "Confirm deletion"), "confirm-delete-entry", `data-id="${item.id}"`, "danger small")}</div></div>` : ""}`,
    async (values, form) => {
      const r = await api(
        item.id ? `/entries/${item.id}` : `/presets/${presetId}/entries`,
        item.id ? "PATCH" : "POST",
        {
          title: values.title,
          weekday: Number(values.weekday),
          start_min: mins(values.start),
          end_min: endMins(values.end),
          place: values.place,
        },
      );
      savedId = item.id || r.id;
      if (version === state.routeVersion && dialog.contains(form))
        await route();
      toast(t("일정을 저장했습니다.", "Schedule saved."));
    },
    t("일정 저장", "Save schedule"),
  );
  dialog.classList.add("schedule-dialog");
  $("form", dialog).id = "entry-form";
  const titleInput = $("[name=title]", dialog);
  const marker = document.createElement("span");
  marker.setAttribute("aria-hidden", "true");
  titleInput.closest("label").prepend(marker);
  const paintMarker = () => {
    marker.className = `schedule-dot schedule-color-${scheduleColor(titleInput.value)}`;
  };
  paintMarker();
  titleInput.addEventListener("input", paintMarker);
  dialog.addEventListener(
    "close",
    () => {
      dialog.classList.remove("schedule-dialog");
      const target = focusBefore?.isConnected
        ? focusBefore
        : (matchMedia("(max-width:760px)").matches &&
          state.mobileScheduleView === "list"
            ? $(`.schedule-list-row[data-id="${savedId}"]`)
            : $(`.week-event[data-id="${savedId}"]`)) ||
          $(".timetable-toolbar [data-action=add-entry]");
      target?.focus({ preventScroll: true });
      if (!dialog.open && dialog.querySelector("#entry-form"))
        dialog.replaceChildren();
    },
    { once: true },
  );
  $("[name=title]", dialog).focus();
}
let scheduleIgnoreClickUntil = 0;
function bindScheduleGrid() {
  document.querySelectorAll(".week-column").forEach((col) => {
    let drag;
    const start = Number(col.dataset.start),
      end = Number(col.dataset.end);
    const minute = (y) =>
      Math.max(
        start,
        Math.min(
          end - 30,
          start +
            Math.floor(
              (((y - col.getBoundingClientRect().top) /
                col.getBoundingClientRect().height) *
                (end - start)) /
                30,
            ) *
              30,
        ),
      );
    const preview = $(".week-selection", col);
    const paint = (current) => {
      preview.hidden = false;
      preview.style.top = `${((Math.min(drag.start, current) - start) / (end - start)) * 100}%`;
      preview.style.height = `${((Math.abs(current - drag.start) + 30) / (end - start)) * 100}%`;
    };
    col.onpointerdown = (ev) => {
      if (
        ev.pointerType !== "mouse" ||
        ev.button !== 0 ||
        !ev.target.closest(".week-slot")
      )
        return;
      drag = { start: minute(ev.clientY) };
      col.setPointerCapture(ev.pointerId);
      paint(drag.start);
    };
    col.onpointermove = (ev) => {
      if (drag) paint(minute(ev.clientY));
    };
    col.onpointercancel = () => {
      drag = null;
      preview.hidden = true;
    };
    col.onpointerup = (ev) => {
      if (!drag) return;
      const at = minute(ev.clientY),
        from = drag.start;
      drag = null;
      preview.hidden = true;
      scheduleIgnoreClickUntil = performance.now() + 400;
      scheduleDialog(
        {},
        {
          day: Number(col.dataset.weekday),
          start: Math.min(from, at),
          end: Math.max(from, at) + 30,
        },
      );
    };
    col.onkeydown = (ev) => {
      const cell = ev.target.closest(".week-slot");
      if (
        !cell ||
        ![
          "ArrowDown",
          "ArrowUp",
          "ArrowLeft",
          "ArrowRight",
          "Home",
          "End",
        ].includes(ev.key)
      )
        return;
      ev.preventDefault();
      const cols = [...document.querySelectorAll(".week-column")];
      let dayIndex = cols.indexOf(col),
        rowIndex = [...col.querySelectorAll(".week-slot")].indexOf(cell);
      if (ev.key === "ArrowDown") rowIndex++;
      if (ev.key === "ArrowUp") rowIndex--;
      if (ev.key === "ArrowRight") dayIndex++;
      if (ev.key === "ArrowLeft") dayIndex--;
      if (ev.key === "Home") rowIndex = 0;
      if (ev.key === "End") rowIndex = (end - start) / 30 - 1;
      const nextCol = cols[Math.max(0, Math.min(cols.length - 1, dayIndex))];
      const rows = [...nextCol.querySelectorAll(".week-slot")];
      const next = rows[Math.max(0, Math.min(rows.length - 1, rowIndex))];
      nextCol.querySelectorAll(".week-slot").forEach((x) => (x.tabIndex = -1));
      next.tabIndex = 0;
      next.focus();
    };
  });
}
const eventLabel = (code) =>
  ({
    created: t(
      "약속을 만들었습니다. 가능한 시간을 모으고 있습니다.",
      "Meeting created. Collecting everyone’s availability.",
    ),
    updated: t("약속 설정을 변경했습니다.", "Meeting settings updated."),
    member_joined: t(
      "새 참여자가 약속에 참여했습니다.",
      "A participant joined the meeting.",
    ),
    attendance_declined: t("약속 불참 표시", "Attendance declined"),
    attendance_restored: t("약속 불참 취소", "Attendance restored"),
    member_left: t(
      "참여자가 약속에서 탈퇴했습니다.",
      "A participant left the meeting.",
    ),
    member_removed: t(
      "방장이 참여자를 내보냈습니다.",
      "The host removed a participant.",
    ),
    time_confirmed: t(
      "시간이 확정되었습니다. 방장이 장소를 입력하면 완료됩니다.",
      "Time confirmed. The host can now add the place.",
    ),
    time_changed: t(
      "시간이 변경되었습니다. 만날 장소를 확인하세요.",
      "The time changed. Review the meeting place.",
    ),
    confirmed: t(
      "시간과 장소가 확정되었습니다.",
      "The time and place are confirmed.",
    ),
    final_changed: t(
      "확정 시간과 장소를 변경했습니다.",
      "The confirmed time and place changed. Review the updated details.",
    ),
    place_changed: t(
      "확정 장소를 변경했습니다.",
      "The confirmed place was updated.",
    ),
    reopened: t(
      "시간 수집을 다시 시작했습니다.",
      "Availability collection was restarted.",
    ),
    host_transferred: t(
      "약속 방장이 변경되었습니다.",
      "Meeting hosting was transferred.",
    ),
    legacy: t(
      "이전 버전에서 이어진 약속 기록입니다.",
      "Meeting history retained from the previous version.",
    ),
  })[code] || t("약속이 갱신되었어요.", "The meeting was updated.");
function inviteButton(scope, id) {
  const label =
    scope === "project"
      ? t("그룹 초대하기", "Invite to group")
      : t("약속 초대하기", "Invite to meeting");
  return `<button type="button" class="resource-invite" data-action="invite" data-scope="${scope}" data-id="${id}" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M19 7v8m-4-4h8"/></svg><span>${t("초대하기", "Invite")}</span></button>`;
}
function meetingTitle(m, heading = false) {
  return `<div class="resource-title">${heading ? `<h1>${bindValue(m.name)}</h1>` : `<a class="meeting-context-title" href="#meeting/${m.id}/overview">${bindValue(m.name)}</a>`}<button type="button" class="meeting-manage" data-action="meeting-options" aria-label="${t("약속 관리", "Manage meeting")}" title="${t("약속 관리", "Manage meeting")}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 16-.5 4.5L8 20l11-11-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/></svg></button></div>`;
}

function meetingHeader(m) {
  const tabs = [
    ["results", t("시간 조율", "Find a time")],
    ["place", t("장소 조율", "Choose a place")],
    ["final", t("확정", "Confirmed")],
  ];
  const key =
    {
      overview:
        m.status === "confirmed"
          ? "final"
          : m.status === "origins"
            ? "place"
            : "results",
      "time-form": "results",
      availability: "results",
      "response-sent": "results",
      "origin-saved": "place",
      origin: "place",
      "edit-final": "final",
      share: "final",
      "final-updated": "final",
    }[state.tab] || state.tab;
  const index = tabs.findIndex((x) => x[0] === key);
  return `<div class="meeting-top"><nav class="step-nav" id="meeting-step-nav" aria-label="${t("약속 진행", "Meeting steps")}">${tabs.map(([k, label], i) => button(`0${i + 1} ${label}`, "tab", `data-tab="${k}" ${(["origin", "place"].includes(k) && m.status === "collecting") || (k === "final" && m.status !== "confirmed") ? "disabled" : ""}`, k === key ? "active" : "")).join("")}</nav><button type="button" class="mobile-step ghost small" data-action="toggle-steps" aria-controls="meeting-step-nav" aria-expanded="false">${index >= 0 ? `0${index + 1} / 03 · ${tabs[index][1]}` : t("전체 단계", "All steps")} ▾</button></div>`;
}

function confirmedTimeMarkup(m) {
  if (!m.confirmed_date) return "";
  const editable = m.host_id === state.user.id && ["overview", "results", "place", "edit-final"].includes(state.tab);
  return `<section class="confirmed-time" aria-label="${t("확정된 약속 시간", "Confirmed meeting time")}"><div class="confirmed-time-top"><p class="confirmed-time-status">${t("확정된 시간", "Confirmed time")}</p>${editable ? `<button type="button" class="confirmed-time-edit" data-action="edit-time" aria-label="${t("확정 시간 변경", "Change confirmed time")}" title="${t("확정 시간 변경", "Change confirmed time")}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 16-.5 4.5L8 20l11-11-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/></svg></button>` : ""}</div><div class="confirmed-time-value"><p class="confirmed-time-date">${bindValue(dateLabel(m.confirmed_date))}</p><p class="confirmed-time-range">${bindValue(`${hm(m.confirmed_start)}–${hm(m.confirmed_end)}`)} <small>KST</small></p></div>${m.status !== "confirmed" ? `<p class="confirmed-time-pending">${t("장소 조율 중", "Choosing a place")}</p>` : ""}</section>`;
}

function overview(m) {
  const own = m.host_id === state.user.id;
  const responded = m.members.filter((u) => u.responded).length;
  const collecting = m.status === "collecting",
    confirmed = m.status === "confirmed";
  const answered = m.my_response;
  let headline, description, action, destination;
  if (confirmed) {
    headline = t("약속이 확정되었습니다", "Your meeting is confirmed");
    description = t(
      "정해진 시간과 장소를 확인하고 참여자에게 공유하세요.",
      "Check the time and place, then share the details.",
    );
    action = t("확정 내용 보기", "View confirmed details");
    destination = "final";
  } else if (!collecting) {
    headline = own
      ? t("만날 장소를 입력하세요", "Add the meeting place")
      : t("방장이 장소를 정하고 있습니다", "The host is choosing a place");
    description = own
      ? t(
          "시간은 정해졌습니다. 장소를 입력하면 약속이 확정됩니다.",
          "The time is set. Add a place to confirm the meeting.",
        )
      : t(
          "시간은 정해졌습니다. 장소가 확정되면 여기에서 확인할 수 있습니다.",
          "The time is set. The confirmed place will appear here.",
        );
    action = own
      ? t("장소 입력하기", "Set the place")
      : t("장소 결정 현황", "Place status");
    destination = "place";
    if (m.place_helper_active && !m.helper_origin_submitted && !m.members.find((u) => u.id === state.user.id)?.absent) {
      headline = t("출발 주소를 입력하세요", "Enter your departure address");
      description = t("주소는 조율하는 동안만 사용하며 다른 참여자에게 공개하지 않습니다.", "Your address is temporary and stays private from other participants.");
      action = t("내 출발 지역 입력", "Enter my departure area");
    }
  } else if (!answered) {
    headline = t("가능한 시간을 알려주세요", "Share your availability");
    description = t(
      "시간을 선택해 제출하면 방장이 응답을 보고 최종 시간을 정합니다.",
      "Select your available times. The host reviews responses and sets the time.",
    );
    action = t("내 가능 시간 응답", "My availability");
    destination = "availability";
  } else if (own) {
    headline =
      responded === m.members.length
        ? t(
            "응답이 모였습니다. 시간을 정하세요",
            "Everyone has responded. Choose a time",
          )
        : t("응답 결과를 확인하세요", "Review the availability results");
    description = t(
      "가능한 인원을 비교한 뒤 약속 시간을 확정하세요.",
      "Compare availability, then confirm the meeting time.",
    );
    action = t("시간 응답 현황 보기", "View time responses");
    destination = "results";
  } else {
    headline = t("시간 응답을 제출했습니다", "Your availability is submitted");
    description = t(
      "방장이 응답 결과를 보고 시간을 확정합니다. 그전까지 응답을 수정할 수 있습니다.",
      "The host will set the time. You can still update your response.",
    );
    action = t("내 응답 수정", "Edit my response");
    destination = "availability";
  }
  const secondary =
    destination === "results"
      ? button(
          t("내 응답 수정", "Edit my response"),
          "tab",
          'data-tab="availability"',
          "ghost",
        )
      : collecting
        ? button(
            t("시간 응답 현황 보기", "View time responses"),
            "tab",
            'data-tab="results"',
            "ghost",
          )
        : "";
  const times = m.confirmed_date
    ? `${dateLabel(m.confirmed_date)}<br>${hm(m.confirmed_start)}–${hm(m.confirmed_end)} KST`
    : t("아직 정하지 않았습니다", "Not set yet");
  const place = m.place_name
    ? bindValue(m.place_name)
    : collecting
      ? t("시간 결정 후 정합니다", "Choose after setting the time")
      : own
        ? t("장소 입력이 필요합니다", "Place needed")
        : t("방장이 정하고 있습니다", "Waiting for the host");
  const responseLabel = (u) =>
    !collecting
      ? u.id === m.host_id
        ? t("방장", "Host")
        : t("참여자", "Participant")
      : u.responded
        ? t("응답 완료", "Responded")
        : t("미응답", "Awaiting response");
  return `<article class="work-surface meeting-overview"><header class="overview-heading"><p class="overview-status">${statusLabel(m.status)}</p>${meetingTitle(m, true)}</header>${meetingHeader(m)}${confirmedTimeMarkup(m)}<section class="overview-next" aria-labelledby="overview-next-title"><div><h2 id="overview-next-title">${headline}</h2><p>${description}</p></div><div class="row">${button(action, "tab", `data-tab="${destination}"`, "primary next-action")}${secondary}</div></section><div class="overview-columns${collecting ? " overview-columns-single" : ""}"><div class="overview-main"><section class="overview-details" aria-labelledby="overview-details-title"><h2 id="overview-details-title">${t("약속 정보", "Meeting details")}</h2><dl>${!m.confirmed_date ? `<div><dt>${t("시간", "When")}</dt><dd>${times}</dd></div>` : ""}<div><dt>${m.place_is_area?t("만날 지역", "Meeting area"):t("장소", "Where")}</dt><dd class="${m.place_name ? "is-set" : ""}">${place}${m.place_region && !m.place_is_area ? `<small class="overview-place-address">${bindValue(m.place_region)}</small>` : ""}${m.place_is_area ? `<small class="overview-place-address">${t("세부 장소는 정하지 않았습니다.", "No specific venue is set.")}</small>` : ""}${m.place_is_example ? `<small class="overview-place-address">${t("데모 예시 장소", "Fictional demo venue")}</small>` : ""}${m.place_url ? `<a class="subtle-link" href="${bindValue(m.place_url)}" target="_blank" rel="noopener noreferrer">${t("장소 링크 열기", "Open place link")}</a>` : ""}</dd></div>${collecting ? `<div><dt>${t("시간 조율 범위", "Availability window")}</dt><dd>${dateLabel(m.start_date)}${m.start_date !== m.end_date ? ` – ${dateLabel(m.end_date)}` : ""}<br>${hm(m.day_start)}–${hm(m.day_end)} KST</dd></div>` : ""}${m.place_description ? `<div><dt>${t("안내", "Notes")}</dt><dd>${bindValue(m.place_description)}</dd></div>` : ""}</dl><div class="overview-participant-summary"><span>${t("참여자", "Participants")} ${m.members.length}${t("명", "")}</span>${collecting ? `<span>${t("미응답", "Awaiting response")} ${m.members.length - responded}${t("명", "")}</span>` : ""}${button(t("참여자 보기", "View participants"), "members", 'data-scope="meeting"', "ghost small")}</div></section></div>${collecting ? "" : `<aside class="overview-resources" aria-label="${t("자료 바로가기", "Resources")}">${linksMarkup(m.shortcuts, "meeting", m.id, own, t("약속 바로가기", "Meeting shortcuts"))}${m.project_access ? linksMarkup(m.project_shortcuts, "project", m.project_id, m.project_owner_id === state.user.id, t("공통 바로가기", "Shared shortcuts")) : ""}</aside>`}</div>${attendanceMarkup(m)}<footer class="overview-footer">${m.events.some((x) => !["created", "legacy"].includes(x.code)) ? `<details><summary>${t("진행 기록", "Activity history")}</summary>${m.events.filter((x) => !["created", "legacy"].includes(x.code)).map((x) => `<div class="event"><small>${timestamp(Date.parse(x.created_at.replace(" ", "T") + "Z"))} KST</small>${eventLabel(x.code)}</div>`).join("")}</details>` : ""}<p class="meta">${t("삭제 예정", "Scheduled deletion")}: ${timestamp(m.expires_at)} KST</p></footer></article>`;
}

let selectedSlots = new Set(),
  busySlots = new Set(),
  mobileDate = "",
  dragValue = null,
  dragChanged = false;
const slotKey = (date, minute) => `${date}|${minute}`;
function slotStateLabel(key) {
  return selectedSlots.has(key)
    ? t("가능한 시간으로 선택됨", "Selected as available")
    : busySlots.has(key)
      ? t("일정 있음", "Busy in timetable")
      : t("미선택", "Not selected");
}
const slotAccessibleLabel = (date, time, key) =>
  `${dateLabel(date)} ${time} ${slotStateLabel(key)}`;
function slotDetail(m, date, minute, availableIds) {
  const available = new Set(availableIds || []);
  const names = (members) =>
    members.map((u) => u.name).join(", ") || t("없음", "None");
  return [
    `${dateLabel(date)} ${hm(minute)}–${hm(minute + 30)} KST`,
    `${t("가능", "Available")}: ${names(m.members.filter((u) => u.responded && available.has(u.id)))}`,
    `${t("불가능", "Unavailable")}: ${names(m.members.filter((u) => u.responded && !available.has(u.id)))}`,
    `${t("미응답", "Not responded")}: ${names(m.members.filter((u) => !u.responded))}`,
  ].join("\n");
}
function gridMarkup(m, result = false) {
  const ds = dates(m);
  mobileDate = ds.includes(mobileDate) ? mobileDate : ds[0];
  const counts = new Map(
    m.availability.map((s) => [slotKey(s.date, s.minute), s.available_count]),
  );
  const slotMembers = new Map(
    m.availability.map((s) => [
      slotKey(s.date, s.minute),
      s.available_user_ids,
    ]),
  );
  return `<div class="time-grid-navigation"><div class="date-picker" role="group" aria-label="${t("날짜 선택", "Choose date")}">${ds.map((d) => button(dateLabel(d), "date", `data-date="${d}" aria-pressed="${d === mobileDate}"`, d === mobileDate ? "active" : "")).join("")}</div>${result ? `<div class="heatmap-detail" id="heatmap-detail" role="status" aria-live="polite">${t("시간 칸에 마우스를 올리거나 눌러 가능한 사람과 불가능한 사람을 확인하세요.", "Hover, focus or tap a time slot to see who is available or unavailable.")}</div>` : ""}</div><div class="availability-wrap ${result ? "availability-results" : "availability-editor"}"><div class="availability ${result ? "result-grid" : ""}" style="--days:${ds.length}"><div class="grid-head">${t("시간", "Time")}</div>${ds.map((d) => `<div class="grid-head">${dateLabel(d)}</div>`).join("")}${Array.from(
    { length: (m.day_end - m.day_start) / 30 },
    (_, i) => {
      const minute = m.day_start + i * 30;
      return `<span class="time-label">${hm(minute)}</span>${ds.map((d) => (result ? `<button type="button" class="slot result heat-cell ${d === mobileDate ? "shown" : ""}" data-day="${d}" data-result="${slotKey(d, minute)}" data-detail="${bindValue(slotDetail(m, d, minute, slotMembers.get(slotKey(d, minute))))}" aria-label="${bindValue(slotDetail(m, d, minute, slotMembers.get(slotKey(d, minute))))}" style="--heat:${m.members.length ? (counts.get(slotKey(d, minute)) || 0) / m.members.length : 0}"><strong class="slot-range">${hm(minute)}–${hm(minute + 30)}</strong></button>` : `<button type="button" class="slot ${d === mobileDate ? "shown" : ""}" data-slot="${slotKey(d, minute)}" data-time="${hm(minute)}–${hm(minute + 30)}" data-day="${d}" aria-label="${bindValue(slotAccessibleLabel(d, `${hm(minute)}–${hm(minute + 30)}`, slotKey(d, minute)))}" aria-pressed="${selectedSlots.has(slotKey(d, minute))}"></button>`)).join("")}`;
    },
  ).join("")}</div></div>`;
}
function availabilityMarkup(m) {
  if (m.status !== "collecting")
    return `<h2>${t("장소 조율 중", "Choosing a place")}</h2>${confirmedTimeMarkup(m)}<p class="meta tight">${t("시간 응답은 읽기 전용입니다. 가능한 인원 결과를 확인할 수 있습니다.", "Availability responses are read-only. You can still review the results.")}</p>${button(t("시간 응답 현황 보기", "View time responses"), "tab", 'data-tab="results"', "primary spaced")}`;
  let draft;
  try {
    draft = JSON.parse(sessionStorage.getItem(draftKey(m)));
  } catch {}
  if (draft?.revision !== m.time_revision) {
    draft = null;
    try {
      sessionStorage.removeItem(draftKey(m));
    } catch {}
  }
  const validSlot = (key) => {
    if (typeof key !== "string") return false;
    const [d, minute] = key.split("|");
    const n = Number(minute);
    return (
      dates(m).includes(d) &&
      Number.isInteger(n) &&
      n % 30 === 0 &&
      n >= m.day_start &&
      n < m.day_end
    );
  };
  selectedSlots = new Set(
    (draft?.slots || m.my_slots.map((s) => slotKey(s.date, s.minute))).filter(
      validSlot,
    ),
  );
  busySlots = new Set((draft?.busy || []).filter(validSlot));
  return `<h2>${t("가능한 시간을 선택하세요", "Choose your available times")}</h2><p class="meta tight">${dateLabel(m.start_date)} – ${dateLabel(m.end_date)} · ${t("30분 단위", "30-minute slots")}</p><details class="preset-options tight"><summary>${t("내 일정 시간 제외하기", "Exclude my scheduled times")}</summary><div class="row tight">${state.presets.length ? button(t("내 시간표 적용", "Apply my schedule"), "copy-preset") : ""}${button(t("내 시간표 편집", "Edit my timetable"), "edit-timetable")}</div><p class="meta tight">${t("등록한 일정 시간을 빼고 나머지를 가능한 시간으로 선택합니다. 확인 후 제출하세요.", "Select times outside your scheduled events as available. Review before submitting.")}</p></details><p class="meta tight input-help">${t("가능한 칸을 선택하세요. PC에서는 드래그할 수 있습니다.", "Select available slots. On desktop, you can drag across slots.")}</p><p class="availability-sharing-note">${t("내 이름과 시간별 가능 여부가 약속 참여자에게 공개됩니다.", "Your name and availability are shared with meeting participants.")}</p>${gridMarkup(m)}<div class="legend"><span><i></i>${t("참석 가능", "Available")}</span><span><i class="gray"></i>${t("내 일정", "Busy in timetable")}</span></div><div class="sticky-actions">${button(t("선택 지우기", "Clear selection"), "clear-slots")}${button(t("시간 응답 제출", "Submit availability"), "submit-slots", "", "primary")}</div>`;
}
function resultsMarkup(m) {
  const responded = m.members.filter((u) => u.responded).length,
    common = m.availability.some((s) => s.available_count === m.members.length);
  if (m.confirmed_date && state.editingConfirmedTime !== m.id)
    return `<div class="results-after-decision">${confirmedTimeMarkup(m)}<section><h2>${t("시간 조율 완료", "Time set")}</h2><p class="meta">${t("시간 현황은 확정 시간을 변경할 때 다시 볼 수 있습니다.", "Open the availability grid when you need to change the time.")}</p>${button(m.status === "confirmed" ? t("확정 정보 보기", "View confirmed details") : t("장소 조율로", "Choose a place"), "tab", `data-tab="${m.status === "confirmed" ? "final" : "place"}"`, "primary")}</section></div>`;
  return `${confirmedTimeMarkup(m)}<div class="between results-heading"><h2>${t("시간 현황", "Availability")}</h2><div class="row">${button(t("내 시간 응답", "My availability"), "tab", 'data-tab="availability"', "small")}${button(t("응답 새로고침", "Refresh responses"), "refresh-results", "", "small")}</div></div><p class="meta tight" role="status">${t(`${m.members.length}명 중 ${responded}명 응답 · 미응답 ${m.members.length - responded}명`, `${responded} of ${m.members.length} responded · ${m.members.length - responded} awaiting response`)} · ${t("마지막 확인", "Last checked")} ${new Date().toLocaleTimeString(language === "ko" ? "ko-KR" : "en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Seoul", hour12: false })}</p><p class="decision-rule">${t("가능 시간은 모두가 응답하고, 방장이 최종 시간을 정합니다.", "Everyone shares availability. The host sets the final time.")}</p>${m.host_id === state.user.id ? `<p class="grid-selection-help">${t("시작 칸과 마지막 칸을 선택하세요.", "Choose the first and last slots.")} <span class="grid-drag-hint">${t("PC에서는 같은 날짜 안에서 드래그할 수도 있습니다.", "On desktop, you can also drag within one date.")}</span></p>` : ""}<div class="heat-legend"><span>${t("가능 인원 적음", "Fewer available")}</span><i aria-hidden="true"></i><span>${t("많음", "More")}</span></div>${gridMarkup(m, true)}${timeDecisionMarkup(m)}${m.confirmed_date ? `<div class="row spaced">${button(m.status === "confirmed" ? t("확정 내용 보기", "View confirmed details") : m.host_id === state.user.id ? t("장소 입력하기", "Set the place") : t("장소 진행 보기", "View place status"), "tab", `data-tab="${m.status === "confirmed" ? "final" : "place"}"`, "primary")}</div>` : ""}<p class="meta tight">${t("아직 응답하지 않은 사람은 가능 인원에 포함하지 않습니다.", "People who have not responded are not counted as available.")}</p>${responded === m.members.length && !common ? `<p class="note tight">${t("모두 가능한 시간이 없습니다. 날짜 범위를 바꾸거나 참여자와 시간을 조율하세요.", "No slot works for everyone. Adjust the date range or agree on a time together.")}</p>` : ""}<details class="tight"><summary>${t("참여자별 응답 상태", "Response status by participant")}</summary><div class="member-chips">${m.members.map((u) => `<span>${bindValue(u.name)} · ${u.responded ? t("응답 완료", "Responded") : t("미응답", "Awaiting response")}</span>`).join("")}</div></details>`;
}
function timeDecisionMarkup(m) {
  if (m.host_id !== state.user.id)
    return `<p class="meta spaced">${t("방장이 응답 결과를 확인하고 시간을 확정합니다.", "The host reviews responses and confirms the time.")}</p>`;
  return `<form id="time-decision-form" class="time-decision spaced" aria-labelledby="time-decision-title"><h2 id="time-decision-title">${t("약속 시간 결정", "Choose the meeting time")}</h2><p id="time-selection" class="time-selection" role="status" aria-live="polite">${t("현황판에서 시간을 선택하세요.", "Choose a time on the availability grid.")}</p><p id="range-hint" class="meta"></p>${m.confirmed_date && m.members.some((u) => u.origin_submitted) ? `<label class="row time-change-consent"><input type="checkbox" name="reset_decisions">${t("시간 변경 시 선택 입력한 출발 지역을 삭제합니다. 확정된 장소는 유지됩니다.", "Changing the time clears optional departure areas. The confirmed place is kept.")}</label>` : ""}${errorHtml}<div class="row"><button type="submit" class="primary" disabled>${m.confirmed_date ? t("시간 변경", "Change time") : t("시간 확정", "Confirm time")}</button>${button(t("선택 지우기", "Clear selection"), "clear-time-choice", "", "ghost")}</div></form>`;
}
const provinces = [
  ["서울특별시", "Seoul"],
  ["경기도", "Gyeonggi"],
  ["인천광역시", "Incheon"],
  ["부산광역시", "Busan"],
  ["대구광역시", "Daegu"],
  ["광주광역시", "Gwangju"],
  ["대전광역시", "Daejeon"],
  ["울산광역시", "Ulsan"],
  ["세종특별자치시", "Sejong"],
  ["강원특별자치도", "Gangwon"],
  ["충청북도", "Chungcheongbuk-do"],
  ["충청남도", "Chungcheongnam-do"],
  ["전북특별자치도", "Jeonbuk"],
  ["전라남도", "Jeollanam-do"],
  ["경상북도", "Gyeongsangbuk-do"],
  ["경상남도", "Gyeongsangnam-do"],
  ["제주특별자치도", "Jeju"],
];
function originMarkup(m) {
  return `<h2>${t("이날 어디에서 출발하나요?", "Where will you depart from?")}</h2><p class="meta tight">${t("확정 시간", "Confirmed time")} · ${bindValue(timeText(m))}</p><form class="panel form-panel stack spaced" id="origin-form">${select(
    t("시·도 *", "Province / city *"),
    "province",
    provinces.map(([ko, en]) => [ko, t(ko, en)]),
    m.my_origin?.province || "서울특별시",
  )}${field(t("시·군·구 *", "District *"), "district", m.my_origin?.district || "", "text", `required maxlength="30" placeholder="${t("예: 노원구", "e.g. Nowon-gu")}"`)}<p class="meta">${t("확정된 시간에 출발할 지역을 선택하세요. 나만 볼 수 있습니다.", "Enter an area, not a street address. Your departure area is not shown to other participants.")}</p>${errorHtml}<button class="primary" type="submit">${t("출발 지역 저장", "Save departure area")}</button></form><p class="meta spaced">${t("출발 지역 응답", "Departure responses")} ${m.members.filter((u) => u.origin_submitted).length}/${m.members.length}</p>`;
}
function placeTimeCaption(m) {
  return `<p>${bindValue(timeText(m))}</p>${m.host_id===state.user.id?`<button type="button" class="confirmed-time-edit" data-action="edit-time" aria-label="${t("확정 시간 변경","Change confirmed time")}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m4 16-.5 4.5L8 20l11-11-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/></svg></button>`:""}`;
}
function placeHelperMarkup(m) {
  return m.status === "origins" ? `<button type="button" id="open-place-helper" class="secondary">${t("AI 장소 추천", "AI venue suggestions")}</button><dialog id="place-helper-dialog" class="place-helper-dialog" aria-labelledby="place-helper-title"><header class="helper-dialog-heading"><div><h2 id="place-helper-title">${t("AI 장소 추천 도우미", "AI venue recommendation helper")}</h2><p class="meta">${t("출발 주소로 이동을 비교하고 공간을 추천받으세요.", "Compare travel from departure addresses and find venues.")}</p></div><button type="button" id="close-place-helper" aria-label="${t("도우미 닫기", "Close helper")}">×</button></header><div id="place-helper-content"></div></dialog>` : "";
}
function placeEditorMarkup(m, editing=false) {
  const item={...m,...readPlaceDraft(m)};
  return `<section class="place-workspace"><header class="place-toolbar"><div><h2>${t("만날 장소", "Meeting place")}</h2><p class="meta">${t("검색 결과나 지도 핀을 눌러 선택하세요. 추천 장소 외에도 직접 정할 수 있습니다.", "Select a search result or map pin, or enter your own venue.")}</p></div>${placeHelperMarkup(m)}</header><form id="${editing?'final-edit-form':'place-form'}" class="venue-editor" autocomplete="off"><input type="hidden" name="is_area" value="${item.place_is_area ? "on" : ""}"><label for="place-query">${t("장소 검색·입력", "Search or enter a place")}</label><div class="venue-search-row"><input id="place-query" name="name" value="${bindValue(item.place_name||'')}" maxlength="80" required placeholder="${t("장소명 또는 주소 · 예: 신촌 독수리다방", "Place or address, e.g. Doksuri Dabang")}"><button id="search-place" type="button">${t("검색", "Search")}</button></div><div class="venue-search-body"><div id="place-map" class="place-map"></div><div id="place-search-results" aria-live="polite"></div></div><div id="selected-place" class="selected-place" aria-live="polite"></div><details class="place-extra"><summary>${t("주소·링크·안내 직접 수정", "Edit address, link or note")}</summary><div class="stack">${field(t("위치·주소", "Address"),"region",item.place_region||'',"text",'maxlength="200"')}${field(t("장소 정보 URL", "Place URL"),"url",item.place_url||'',"url",'maxlength="2000"')}${field(t("참여자에게 안내", "Note for participants"),"description",item.place_description||'',"text",'maxlength="500"')}<label class="place-example"><input type="checkbox" name="is_example" ${item.place_is_example?'checked':''}>${t("가상의 장소", "Fictional place")}</label></div></details>${errorHtml}<footer class="venue-confirm-bar"><p class="meta">${t("선택한 장소는 확정 전까지 변경할 수 있습니다.", "You can change the selection before confirming.")}</p><div class="row"><button type="submit" class="primary">${editing?t("변경 저장","Save changes"):t("이 장소로 확정","Confirm this place")}</button>${editing?button(t("수정 취소","Discard changes"),"discard-place-edit"):''}</div></footer></form></section>`;
}
function placeMarkup(m) {
  const own=m.host_id===state.user.id;
  if(m.status==='confirmed')return own?editFinalMarkup(m):finalMarkup(m);
  return `<div class="place-page-heading"><h2>${t("장소 조율 중", "Choosing a place")}</h2>${placeTimeCaption(m)}</div>${own?placeEditorMarkup(m):`<section class="place-workspace"><header class="place-toolbar"><div><h2>${t("방장이 장소를 정하고 있습니다.","The host is choosing a place.")}</h2><p class="meta">${t("도우미에서 내 출발 주소를 입력할 수 있습니다.","You can enter your departure address in the helper.")}</p></div>${placeHelperMarkup(m)}</header><div id="place-map" class="place-map"></div></section>`}`;
}
function bindPlaceSearch(m) {
  const form=$("#place-form")||$("#final-edit-form"), target=$("#place-search-results"), mapTarget=$("#place-map");
  const helperDialog=$("#place-helper-dialog");
  if(helperDialog){
    $("#open-place-helper").onclick=()=>helperDialog.showModal();
    $("#close-place-helper").onclick=()=>helperDialog.close();
    helperDialog.addEventListener('close',()=>{const place=helperDialog.dataset.focusPlace==='true';delete helperDialog.dataset.focusPlace;(place?$("#place-query"):$("#open-place-helper"))?.focus();});
  }
  if(!mapTarget)return;
  let points=[],map,sequence=0,selected;
  const status=message=>{if(target)target.textContent=message;};
  async function selectPlace(p){
    if(!form?.isConnected)return;
    selected=p;
    if(!points.some(v=>v.id===p.id))points=[p];
    form.elements.name.value=p.name;
    form.elements.region.value=p.address||'';
    form.elements.url.value=window.MoaMaps.placeUrl(p);
    form.elements.is_example.checked=false;
    form.elements.is_area.value="";
    form.dispatchEvent(new Event('input',{bubbles:true}));
    showSelection();drawResults();map?.setPoints(points,p.id);
    helperDialog?.close();
  }
  function showSelection(){
    const box=$("#selected-place");if(!box)return;
    if(!selected){box.replaceChildren();return;}
    render(box,`<span class="selection-check" aria-hidden="true">✓</span><div><strong>${bindValue(selected.name)}</strong><p>${bindValue(selected.address||'')}</p></div><span class="meta">${t("선택됨","Selected")}</span>`);
  }
  function drawResults(){
    if(!target)return;
    render(target,points.length?`<div class="place-search-list">${points.map((p,i)=>`<button type="button" data-place-index="${i}" aria-pressed="${selected?.id===p.id}"><span class="result-number">${i+1}</span><span><strong>${bindValue(p.name)}</strong><small>${bindValue(p.address)}</small></span></button>`).join('')}</div>`:`<p class="meta">${t("검색 결과가 없습니다. 입력한 장소명을 그대로 사용할 수도 있습니다.","No results. You can also use the place name you entered.")}</p>`);
  }
  async function search(query){
    const ticket=++sequence;
    status(t("장소를 찾고 있습니다…","Searching for places…"));
    try{
      const data=await api(`/meetings/${m.id}/places?q=${encodeURIComponent(query)}`);
      if(!target?.isConnected||ticket!==sequence)return;
      points=data.places;drawResults();map?.setPoints(points,selected?.id);
      return points;
    }catch(error){if(target?.isConnected&&ticket===sequence)status(error.message);}
  }
  async function poi(id){
    const ticket=++sequence;
    try{const data=await api(`/meetings/${m.id}/place-details`,'POST',{id});if(mapTarget.isConnected&&ticket===sequence)await selectPlace(data.place);}
    catch(error){status(error.message);}
  }
  window.MoaMaps.mount(mapTarget,{t,select:selectPlace,onPoi:form?poi:undefined}).then(value=>{map=value;if(points.length)map.setPoints(points,selected?.id);});
  if(!form)return;
  target.onclick=ev=>{const el=ev.target.closest('[data-place-index]');if(el)selectPlace(points[Number(el.dataset.placeIndex)]);};
  $("#search-place").onclick=()=>{const query=form.elements.name.value.trim();if(query.length>=2)search(query);else status(t("장소명이나 주소를 두 글자 이상 입력하세요.","Enter at least two characters."));};
  form.elements.name.onkeydown=ev=>{if(ev.key==='Enter'){ev.preventDefault();$("#search-place").click();}};
  form.elements.name.addEventListener('input',()=>{
    if(form.elements.is_area.value && form.elements.name.value.trim()!==m.place_name)form.elements.is_area.value="";
    sequence++;
    if(selected&&form.elements.name.value!==selected.name){selected=null;form.elements.region.value='';form.elements.url.value='';form.elements.description.value='';showSelection();map?.setPoints(points);}
  });
  for(const key of ['region','url'])form.elements[key].addEventListener('input',()=>{if(form.elements[key].value.trim())form.elements.is_area.value="";});
  form.addEventListener('venue-selected',async ev=>{
    const venue=ev.detail;
    if(Number.isFinite(venue.latitude)&&Number.isFinite(venue.longitude)){await selectPlace(venue);return;}
    const matches=await search(`${venue.name} ${venue.address||''}`.slice(0,100));
    if(matches?.length){helperDialog?.close();target.scrollIntoView({block:'center',behavior:'smooth'});toast(t("지도에서 검색된 장소를 확인하고 선택하세요.","Review and select the matching place on the map."));}
  });
  const initial=window.MoaMaps.pointFromUrl(form.elements.url.value,form.elements.name.value,form.elements.region.value);
  if(initial){selected=initial;points=[initial];showSelection();}
  else if(state.workspace.demo && !form.elements.name.value) search("독수리다방");
}
function bindFinalMap(m){
  const target=$("#final-place-map");if(!target)return;
  if(m.place_is_area)return;
  const point=window.MoaMaps.pointFromUrl(m.place_url,m.place_name,m.place_region);
  window.MoaMaps.mount(target,{t,points:point?[point]:[],readonly:true,select:p=>{const label=$("#final-map-selection");if(label)label.textContent=`${p.name} · ${p.address||''}`;}}).then(()=>{
    if(!point&&target.isConnected){const status=target.querySelector('.map-status');if(status)status.textContent=t("지도 위치를 선택하지 않고 입력한 장소입니다.","This place was entered without selecting a map location.");}
  });
}
function finalMarkup(m) {
  return `<h2>${t("약속이 확정되었습니다", "Your meeting is confirmed")}</h2><p class="lead">${t("확정 내용을 확인하고 참여자에게 공유하세요.", "Review the time and place, then share the details.")}</p><section class="panel confirmed-panel final-summary spaced"><h3>${t("확정 정보", "Confirmed details")}</h3><dl class="confirmed-facts"><div><dt>${t("언제", "When")}</dt><dd class="confirmed-date-time"><span>${bindValue(dateLabel(m.confirmed_date))}</span><strong>${bindValue(`${hm(m.confirmed_start)}–${hm(m.confirmed_end)}`)}</strong><small>KST</small></dd></div><div><dt>${m.place_is_area?t("만날 지역", "Meeting area"):t("어디서", "Where")}</dt><dd>${bindValue(m.place_name)}${m.place_region && !m.place_is_area ? `<small>${bindValue(m.place_region)}</small>` : ""}${m.place_is_area?`<small>${t("세부 장소는 정하지 않았습니다.", "No specific venue is set.")}</small>`:""}</dd></div>${m.place_description ? `<div><dt>${t("안내", "Note")}</dt><dd class="description">${bindValue(m.place_description)}</dd></div>` : ""}</dl>${m.place_is_area?"":'<div id="final-place-map" class="place-map final-place-map"></div><p id="final-map-selection" class="meta" aria-live="polite"></p>'}${m.place_url ? `<a href="${bindValue(m.place_url)}" target="_blank" rel="noopener noreferrer">${t("장소 정보", "Place details")}</a>` : ""}${m.place_is_example ? `<p class="meta">${t("데모 예시 장소", "Fictional demo venue")}</p>` : ""}<div class="row spaced final-actions">${button(t("확정 정보 공유", "Share confirmed details"), "tab", 'data-tab="share"', "primary")}${m.host_id === state.user.id ? button(t("시간 변경", "Change time"), "tab", 'data-tab="results"') + button(t("장소 수정", "Edit place"), "tab", 'data-tab="edit-final"') : ""}</div></section>${attendanceMarkup(m)}<p class="meta spaced">${t("약속 삭제 예정", "Scheduled deletion")}: ${timestamp(m.expires_at)}<br>${t("확정된 약속은 새 참여자를 받지 않아요.", "Confirmed meetings do not accept new participants.")}</p><div class="row spaced">${button(t("참여자", "Participants"), "tab", 'data-tab="members"')}${button(t("약속 자료", "Meeting resources"), "tab", 'data-tab="links"')}</div>`;
}
function shareText(m) {
  return [
    m.name,
    timeText(m),
    m.place_is_area ? `${t("만날 지역", "Meeting area")}: ${m.place_name}` : m.place_name,
    m.place_region,
    m.place_description,
    m.place_url,
  ]
    .filter(Boolean)
    .join("\n");
}
function shareMarkup(m) {
  if (m.status !== "confirmed")
    return `<h2>${t("아직 확정되지 않았어요.", "The meeting is not confirmed yet.")}</h2>`;
  return `<h2>${t("확정 정보 공유", "Share confirmed details")}</h2><p class="meta tight">${t("개인 일정과 출발 지역은 포함하지 않아요.", "Personal schedules and departure areas are not included.")}</p><section class="panel form-panel spaced"><h3>${t("공유 미리보기", "Sharing preview")}</h3><textarea id="share-text" class="share-text tight" readonly aria-label="${t("공유 내용", "Sharing text")}">${bindValue(shareText(m))}</textarea><p id="share-status" role="status" class="meta tight"></p><div class="row spaced">${button(t("공유 내용 복사", "Copy meeting details"), "share-copy", "", "primary")}${button(t("약속으로", "Back to meeting"), "tab", 'data-tab="final"')}</div></section>`;
}
function placeDraftKey(m) {
  return `${draftPrefix()}place:${m.id}`;
}
function readPlaceDraft(m) {
  const key = placeDraftKey(m);
  try {
    return (
      JSON.parse(sessionStorage.getItem(key)) || state.placeDrafts[key] || null
    );
  } catch {
    return state.placeDrafts[key] || null;
  }
}
function clearPlaceDraft(m, key = placeDraftKey(m)) {
  delete state.placeDrafts[key];
  try {
    sessionStorage.removeItem(key);
  } catch {}
}
function rememberPlaceDraft(m, form) {
  const fields = Object.fromEntries(new FormData(form));
  const values = {
    place_name: fields.name,
    place_region: fields.region,
    place_description: fields.description,
    place_url: fields.url,
    place_is_example: fields.is_example === "on",
    place_is_area: fields.is_area === "on",
  };
  const key = placeDraftKey(m);
  if (
    Object.entries(values).every(
      ([k, v]) => v === (k === "place_is_example" || k === "place_is_area" ? !!m[k] : m[k]),
    )
  ) {
    clearPlaceDraft(m);
    return;
  }
  state.placeDrafts[key] = values;
  try {
    sessionStorage.setItem(key, JSON.stringify(values));
  } catch {}
}
function editFinalMarkup(m) {
  if(m.host_id!==state.user.id)return finalMarkup(m);
  return `<div class="place-page-heading"><h2>${t("확정 장소 수정","Edit confirmed place")}</h2>${placeTimeCaption(m)}</div>${placeEditorMarkup(m,true)}`;
}

function responseRanges(m) {
  const ranges = [];
  for (const slot of [...m.my_slots].sort(
    (a, b) => a.date.localeCompare(b.date) || a.minute - b.minute,
  )) {
    const last = ranges.at(-1);
    if (last && last.date === slot.date && last.end === slot.minute)
      last.end += 30;
    else
      ranges.push({
        date: slot.date,
        start: slot.minute,
        end: slot.minute + 30,
      });
  }
  return ranges;
}
function responseSentMarkup(m) {
  if (!m.my_response)
    return `<h2>${t("아직 시간 응답을 제출하지 않았습니다", "You have not submitted availability yet")}</h2>${button(t("가능한 시간 선택", "Choose available times"), "tab", 'data-tab="availability"', "primary spaced")}`;
  const ranges = responseRanges(m),
    days = new Map();
  for (const range of ranges) {
    if (!days.has(range.date)) days.set(range.date, []);
    days.get(range.date).push(range);
  }
  const own = m.host_id === state.user.id;
  return `<section class="response-receipt"><h2>${t("시간 응답을 제출했습니다", "Availability submitted")}</h2><p class="receipt-caption">${m.status !== "collecting" ? t("시간 조율이 끝났습니다.", "The meeting time has been set.") : own ? t("응답 결과를 확인하고 약속 시간을 정하세요.", "Review the responses and set the meeting time.") : t("방장이 응답 결과를 확인하고 약속 시간을 정합니다.", "The host will review the responses and set the meeting time.")}</p>${confirmedTimeMarkup(m)}<div class="response-receipt-summary"><p class="receipt-count">${days.size ? t(`<strong>${days.size}일</strong>의 가능 시간을 제출했습니다.`, `Availability submitted for <strong>${days.size} ${days.size === 1 ? "day" : "days"}</strong>.`) : t("참석 가능한 시간 없음으로 제출했습니다.", "You submitted that no times work for you.")}</p>${days.size ? `<details class="response-details"><summary>${t("제출한 시간 보기", "View submitted times")}</summary><dl class="response-days">${[...days].map(([date, items]) => `<div><dt>${bindValue(dateLabel(date))}</dt><dd>${items.map((x) => `<span>${bindValue(`${hm(x.start)}–${hm(x.end)}`)}</span>`).join("")}</dd></div>`).join("")}</dl></details>` : ""}</div><div class="row receipt-actions">${m.status === "collecting" ? button(t("응답 수정", "Edit response"), "tab", 'data-tab="availability"', "secondary") : button(t("진행 현황", "Overview"), "tab", 'data-tab="overview"', "secondary")}${button(t("결과 확인", "View results"), "tab", 'data-tab="results"', "primary")}</div></section>`;
}
function originSavedMarkup(m) {
  return `<h2>${t("출발 지역을 저장했습니다", "Departure area saved")}</h2><section class="panel spaced"><p>${bindValue(timeText(m))}</p><p>${bindValue(m.my_origin?.province)} ${bindValue(m.my_origin?.district)}</p><p class="meta">${t("", "Only you can see this area.")}</p><div class="row spaced">${button(t("지역 수정", "Edit area"), "tab", 'data-tab="origin"')}${button(m.status === "confirmed" ? t("확정 내용 보기", "View confirmed details") : t("장소 확인", "View place"), "tab", `data-tab="${m.status === "confirmed" ? "final" : "place"}"`, "primary")}</div></section>`;
}
function finalUpdatedMarkup(m) {
  return `<h2>${t("약속 정보를 변경했습니다", "Meeting details updated")}</h2>${confirmedTimeMarkup(m)}<p>${bindValue(m.place_name)}</p><p class="note spaced">${t("변경한 시간과 장소를 참여자에게 공유하세요.", "Share the updated time and place with participants.")}</p><div class="row spaced">${button(t("확정 정보 보기", "View confirmed details"), "tab", 'data-tab="final"', "primary")}${button(t("확정 정보 공유", "Share confirmed details"), "tab", 'data-tab="share"')}</div>`;
}
function meetingLinksMarkup(m) {
  return `<h2>${t("약속 자료", "Meeting resources")}</h2>${linksMarkup(m.shortcuts, "meeting", m.id, m.host_id === state.user.id, t("약속 바로가기", "Meeting shortcuts"))}${linksMarkup(m.project_shortcuts, "project", m.project_id, m.project_owner_id === state.user.id, t("공통 바로가기", "Shared shortcuts"))}`;
}
async function invitePreviewView(token, v) {
  let i;
  try {
    i = await api(`/invites/${encodeURIComponent(token)}`);
  } catch (err) {
    if (v !== state.routeVersion) return;
    const blocked = err.status === 403;
    shell(
      `<h1>${blocked ? t("참여할 수 없는 초대입니다", "This invitation is unavailable") : t("초대 링크가 만료되었습니다", "This invitation has expired")}</h1><p class="note spaced">${bindValue(err.message)}</p><p class="spaced">${t("방장에게 유효한 새 링크를 요청하세요.", "Ask the host for a valid new invitation.")}</p><a class="button-link spaced" href="#groups">${t("내 그룹으로 돌아가기", "Back to my groups")}</a>`,
    );
    return;
  }
  if (v !== state.routeVersion) return;
  if (i.closed) {
    shell(
      `<h1>${t("참여가 마감된 약속입니다", "This meeting is closed to new participants")}</h1><p class="spaced">${bindValue(i.group_name)} / ${bindValue(i.name)}</p><p class="note spaced">${t("확정된 약속에는 새로 참여할 수 없습니다. 방장에게 다른 약속 초대를 요청하세요.", "Confirmed meetings do not accept new participants. Ask the host for another meeting invitation.")}</p><a href="#groups">${t("내 그룹으로 돌아가기", "Back to my groups")}</a>`,
    );
    return;
  }
  shell(
    `<h1>${i.scope === "project" ? t("그룹 초대", "You are invited to a group") : t("약속 초대", "You are invited to a meeting")}</h1><p class="meta tight">${bindValue(i.group_name)}${i.scope === "meeting" ? " / " + bindValue(i.name) : ""}</p><section class="panel form-panel spaced"><h2>${bindValue(i.name)}</h2>${i.scope === "meeting" ? `<p class="spaced">${dateLabel(i.start_date)} – ${dateLabel(i.end_date)} · ${hm(i.day_start)}–${hm(i.day_end)}</p><p class="meta tight">${t("약속 삭제 예정", "Scheduled deletion")}: ${timestamp(i.deletes_at)}</p>` : `<p class="spaced">${bindValue(i.description)}</p>`}<p class="meta tight">${t("초대 유효 기간", "Invitation valid until")}: ${timestamp(i.expires_at)}</p><p class="note spaced">${i.scope === "meeting" ? (i.group_join_required ? t(`이 약속에 참여하려면 ‘${bindValue(i.group_name)}’ 그룹에 가입해야 합니다. 가입하면 그룹 공통 자료·참여자·약속 목록을 볼 수 있습니다. 다른 약속은 각각 참여합니다.`, `To join this meeting, join “${bindValue(i.group_name)}”. You will be able to see shared resources, group participants and the meeting list. Join other meetings separately.`) : t("이 그룹의 멤버로서 해당 약속에 참여합니다. 다른 약속 참여 상태는 바뀌지 않습니다.", "Join this meeting as a group member. Your participation in other meetings stays unchanged.")) : t("그룹 공통 자료를 공유합니다. 약속은 각각 참여합니다.", "Shared group resources are included. Join each meeting separately.")}</p><form id="join-form" class="spaced">${i.group_join_required ? `<label class="row spaced"><input type="checkbox" name="confirm_group_join" required> ${t("그룹 공통 자료·참여자·약속 목록 접근 범위를 확인했고, 그룹 가입에 동의합니다.", "I understand access to shared resources, members and the meeting list, and agree to join the group.")}</label>` : ""}${errorHtml}<button class="primary" type="submit">${i.joined ? t("열기", "Open") : i.group_join_required ? t("그룹 가입 및 약속 참여", "Join group and meeting") : t("초대 수락", "Accept invitation")}</button></form></section>`,
  );
  bindForm($("#join-form"), async () => {
    let r;
    try {
      r = await api("/invites/join", "POST", {
        token,
        confirm_group_join: i.group_join_required === true && $("#join-form [name=confirm_group_join]")?.checked === true,
      });
    } catch (err) {
      if (err.code === "group_join_required") {
        await invitePreviewView(token, state.routeVersion);
        toast(
          t(
            "그룹 가입 여부가 바뀌었습니다. 가입 범위를 확인하세요.",
            "Your group membership has changed. Review the joining details.",
          ),
        );
        return;
      }
      throw err;
    }
    await refresh();
    nav(`#${r.scope === "project" ? "group" : "meeting"}/${r.id}`);
  });
}

async function meetingView(id, v) {
  const [m, presets] = await Promise.all([
    api(`/meetings/${id}`),
    api("/presets"),
  ]);
  if (v !== state.routeVersion) return;
  state.meeting = m;
  if (state.tab === "time-form") state.tab = "results";
  if (["origin", "origin-saved"].includes(state.tab))
    state.tab = m.status === "collecting" ? "overview" : "place";
  if (state.tab === "default")
    state.tab =
      m.status === "confirmed"
        ? "final"
        : m.status === "origins"
          ? "place"
          : "overview";
  if (m.status !== "collecting") {
    try {
      sessionStorage.removeItem(draftKey(m));
    } catch {}
  }
  if (state.tab === "results") {
    const saved = savedTimeDecision(m);
    if (saved?.choice) mobileDate = saved.choice.date;
    else if (!saved && m.confirmed_date) mobileDate = m.confirmed_date;
  }
  state.presets = presets.slice(0, 1);
  currentLinks = [...m.shortcuts, ...m.project_shortcuts];
  if (
    (["origin", "place"].includes(state.tab) && m.status === "collecting") ||
    (state.tab === "final" && m.status !== "confirmed")
  )
    state.tab = "overview";
  history.replaceState(null, "", `#meeting/${m.id}/${state.tab}`);
  let content = (
    {
      overview,
      availability: availabilityMarkup,
      results: resultsMarkup,
      origin: placeMarkup,
      place: placeMarkup,
      final: finalMarkup,
      share: shareMarkup,
      "edit-final": editFinalMarkup,
      "response-sent": responseSentMarkup,
      "origin-saved": originSavedMarkup,
      "final-updated": finalUpdatedMarkup,
      members: (m) => membersMarkup(m, "meeting"),
      links: meetingLinksMarkup,
    }[state.tab] || overview
  )(m);
  if (state.tab !== "overview") content = meetingTitle(m) + meetingHeader(m) + content;
  shell(
    content.includes("<h1>")
      ? content
      : content.replace(/<h2>(.*?)<\/h2>/, "<h1>$1</h1>"),
    `${m.project_name} / ${m.name}`,
  );
  bindPlaceSearch(m);
  bindFinalMap(m);
  if ($("#place-helper-content")) await window.MoaPlaceHelper.mount($("#place-helper-content"), {
    m, own: m.host_id === state.user.id, api, t, field, select, bindForm, provinces, toast,
    onAreaConfirmed: async (area) => {
      await api(`/meetings/${m.id}/confirm-place`, "POST", { name: area.name, region: "", description: "", url: "", is_area: true, time_revision: m.time_revision });
      state.tab = "final";
      await refresh();
      await route();
    },
  });
  if (v !== state.routeVersion) return;
  if (state.tab === "results") bindHeatmap();
  if (state.tab === "availability" && m.status === "collecting")
    bindAvailability(m);
  if ($("#final-edit-form")) {
    const form = $("#final-edit-form");
    form.addEventListener("input", () => rememberPlaceDraft(m, form));
    bindForm(form, async (v) => {
      const version = state.routeVersion,
        draftId = placeDraftKey(m);
      await api(`/meetings/${m.id}/confirmation`, "PATCH", {
        date: m.confirmed_date,
        start_min: m.confirmed_start,
        end_min: m.confirmed_end,
        name: v.name,
        region: v.region,
        description: v.description,
        url: v.url,
        is_example: v.is_example === "on",
        is_area: v.is_area === "on",
        reset_origins: v.reset_origins === "on",
        time_revision: m.time_revision,
      });
      clearPlaceDraft(m, draftId);
      if (version !== state.routeVersion) return;
      state.tab = "final-updated";
      await refresh();
      await route();
    });
  }
  if ($("#origin-form"))
    bindForm($("#origin-form"), async (v) => {
      await api(`/meetings/${m.id}/origin`, "PUT", {
        ...v,
        time_revision: m.time_revision,
      });

      state.tab = "origin-saved";
      await route();
    });
  if ($("#place-form"))
    bindForm($("#place-form"), async (v) => {
      await api(`/meetings/${m.id}/confirm-place`, "POST", {
        ...v,
        is_example: v.is_example === "on",
        is_area: v.is_area === "on",
        time_revision: m.time_revision,
      });
      state.tab = "final";
      await refresh();
      await route();
    });
}
function draftPrefix() {
  return state.workspace.demo
    ? `moa-draft:demo:${state.workspace.demo.namespace}:${state.user?.id}:`
    : `moa-draft:${state.user?.id}:`;
}
function draftKey(m) {
  return `${draftPrefix()}${m.id}`;
}
function clearOtherDemoDrafts(namespace) {
  try {
    Object.keys(sessionStorage)
      .filter(
        (key) =>
          key.startsWith("moa-draft:demo:") &&
          (!namespace || !key.startsWith(`moa-draft:demo:${namespace}:`)),
      )
      .forEach((key) => sessionStorage.removeItem(key));
  } catch {}
}
function endLocalSession() {
  window.MoaGoogle.clear();
  const prefix = draftPrefix();
  try {
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith(prefix))
      .forEach((k) => sessionStorage.removeItem(k));
  } catch {}
  state.user = null;
  state.routeVersion++;
  state.presets = [];
  state.workspace = { projects: [], meetings: [] };
  state.presetId = null;
  state.returnMeetingId = null;
  state.meeting = null;
  state.timeDecision = null;
  state.placeDrafts = {};
  state.project = null;
  selectedSlots.clear();
  busySlots.clear();
  if (dialog.open) dialog.close();
}
function savedTimeDecision(m) {
  return state.timeDecision?.meetingId === m.id &&
    state.timeDecision.revision === m.time_revision
    ? state.timeDecision
    : null;
}
function bindHeatmap() {
  const m = state.meeting,
    grid = $(".result-grid"),
    form = $("#time-decision-form");
  if (!grid) return;
  const saved = savedTimeDecision(m);
  let choice = saved
    ? saved.choice
    : m.confirmed_date
      ? {
          date: m.confirmed_date,
          start: m.confirmed_start,
          end: m.confirmed_end,
        }
      : null;
  let anchor = saved?.anchor || null,
    drag = null;
  const show = (el) => {
    if (!el) return;
    $("#heatmap-detail").textContent = el.dataset.detail;
    grid
      .querySelectorAll("[data-result]")
      .forEach((cell) => cell.classList.toggle("inspected", cell === el));
  };
  const read = (el) => {
    const [date, minute] = el.dataset.result.split("|");
    return { date, minute: Number(minute) };
  };
  const update = () => {
    if (!form) return;
    state.timeDecision = {
      meetingId: m.id,
      revision: m.time_revision,
      choice,
      anchor,
    };
    grid.querySelectorAll("[data-result]").forEach((cell) => {
      const { date, minute } = read(cell);
      const selected =
        !!choice &&
        date === choice.date &&
        minute >= choice.start &&
        minute < choice.end;
      cell.setAttribute("aria-pressed", String(selected));
      cell.classList.toggle("time-chosen", selected);
    });
    $("#time-selection").textContent = choice
      ? `${dateLabel(choice.date)} · ${hm(choice.start)}–${hm(choice.end)} KST`
      : t(
          "현황판에서 시간을 선택하세요.",
          "Choose a time on the availability grid.",
        );
    $("#range-hint").textContent = anchor
      ? t(
          "현재 30분이 선택되었습니다. 더 길게 만나려면 마지막 칸을 선택하세요.",
          "30 minutes selected. Choose the last slot for a longer meeting.",
        )
      : choice
        ? t(
            "다른 시간을 선택하면 새 구간을 지정합니다.",
            "Choose another slot to start a new range.",
          )
        : "";
    const unchanged =
      choice &&
      choice.date === m.confirmed_date &&
      choice.start === m.confirmed_start &&
      choice.end === m.confirmed_end;
    $("button[type=submit]", form).disabled = !choice || !!unchanged;
    $(".error", form).textContent = "";
  };
  const range = (a, b) => ({
    date: a.date,
    start: Math.min(a.minute, b.minute),
    end: Math.max(a.minute, b.minute) + 30,
  });
  const choose = (el) => {
    const point = read(el);
    if (anchor && anchor.date === point.date) {
      choice = range(anchor, point);
      anchor = null;
    } else {
      anchor = point;
      choice = range(point, point);
    }
    update();
  };
  grid.onpointerdown = (ev) => {
    const el = ev.target.closest("[data-result]");
    if (!form || !el || ev.pointerType !== "mouse" || ev.button !== 0) return;
    choose(el);
    drag = { point: read(el) };
    window.addEventListener(
      "pointerup",
      () => {
        drag = null;
      },
      { once: true },
    );
  };
  grid.onpointerover = (ev) => {
    const el = ev.target.closest("[data-result]");
    if (ev.pointerType !== "touch") show(el);
    if (form && drag && ev.buttons === 1 && el) {
      const point = read(el);
      if (
        point.date === drag.point.date &&
        point.minute !== drag.point.minute
      ) {
        choice = range(drag.point, point);
        anchor = null;
        update();
      }
    }
  };
  grid.addEventListener("focusin", (ev) =>
    show(ev.target.closest("[data-result]")),
  );
  grid.onclick = (ev) => {
    const el = ev.target.closest("[data-result]");
    if (!el) return;
    show(el);
    if (form && (ev.detail === 0 || ev.pointerType !== "mouse")) choose(el);
  };
  if (!form) return;
  $("[data-action=clear-time-choice]", form).onclick = () => {
    choice = null;
    anchor = null;
    update();
  };
  // Changing the mobile day begins a new range; a hidden date is never submitted.
  document.querySelectorAll("[data-action=date]").forEach((el) =>
    el.addEventListener("click", () => {
      if (choice && choice.date !== el.dataset.date) {
        choice = null;
        anchor = null;
        update();
      }
    }),
  );
  update();
  bindForm(form, async (v) => {
    if (!choice)
      throw new Error(
        t("현황판에서 시간을 선택하세요.", "Choose a time on the grid."),
      );
    const selected = { ...choice },
      version = state.routeVersion;
    if (
      m.confirmed_date &&
      m.members.some((u) => u.origin_submitted) &&
      v.reset_decisions !== "on"
    )
      throw new Error(
        t(
          "시간 변경에 따른 출발 지역 삭제를 확인하세요.",
          "Confirm clearing departure areas when changing time.",
        ),
      );
    if (m.status === "confirmed") {
      await api(`/meetings/${m.id}/confirmation`, "PATCH", {
        date: selected.date,
        start_min: selected.start,
        end_min: selected.end,
        name: m.place_name,
        region: m.place_region,
        description: m.place_description,
        url: m.place_url,
        is_example: !!m.place_is_example,
        reset_origins: v.reset_decisions === "on",
        time_revision: m.time_revision,
      });
    } else {
      await api(`/meetings/${m.id}/confirm-time`, "POST", {
        date: selected.date,
        start_min: selected.start,
        end_min: selected.end,
        reset_decisions:
          !m.members.some((u) => u.origin_submitted) ||
          v.reset_decisions === "on",
        time_revision: m.time_revision,
      });
    }
    if (version !== state.routeVersion) return;
    state.editingConfirmedTime = false;
    state.tab = "results";
    await refresh();
    await route();
  });
}
function updateSlots() {
  if (state.meeting?.status === "collecting" && $("[data-slot]")) {
    const m = state.meeting;
    const original = new Set(m.my_slots.map((s) => slotKey(s.date, s.minute)));
    const dirty =
      original.size !== selectedSlots.size ||
      [...selectedSlots].some((s) => !original.has(s));
    try {
      if (dirty)
        sessionStorage.setItem(
          draftKey(m),
          JSON.stringify({
            revision: m.time_revision,
            slots: [...selectedSlots],
            busy: [...busySlots],
          }),
        );
      else sessionStorage.removeItem(draftKey(m));
    } catch {}

  }
  document.querySelectorAll("[data-slot]").forEach((el) => {
    const yes = selectedSlots.has(el.dataset.slot),
      busy = busySlots.has(el.dataset.slot);
    el.setAttribute("aria-pressed", String(yes));
    el.setAttribute("aria-label", slotAccessibleLabel(el.dataset.day, el.dataset.time, el.dataset.slot));
    el.classList.toggle("busy", busy && !yes);
    render(
      el,
      `<strong class="slot-range">${bindValue(el.dataset.time)}</strong><span>${yes ? t("가능", "Available") : busy ? t("일정 있음", "Busy") : t("미선택", "Not selected")}</span>`,
    );
  });

}
function applySlot(el, on) {
  if (on) selectedSlots.add(el.dataset.slot);
  else selectedSlots.delete(el.dataset.slot);
  updateSlots();
}
function bindAvailability() {
  updateSlots();
  const grid = $(".availability");
  grid.onpointerdown = (ev) => {
    const el = ev.target.closest("[data-slot]");
    if (!el || ev.pointerType === "touch") return;
    ev.preventDefault();
    dragValue = !selectedSlots.has(el.dataset.slot);
    dragChanged = true;
    applySlot(el, dragValue);
  };
  grid.onpointerover = (ev) => {
    const el = ev.target.closest("[data-slot]");
    if (el && dragValue !== null && ev.buttons === 1) applySlot(el, dragValue);
  };
  grid.onclick = (ev) => {
    const el = ev.target.closest("[data-slot]");
    if (!el) return;
    if (dragChanged) {
      dragChanged = false;
      return;
    }
    applySlot(el, !selectedSlots.has(el.dataset.slot));
  };
  document.onpointerup = () => {
    dragValue = null;
    setTimeout(() => (dragChanged = false), 0);
  };
}
function meetingOptions() {
  const m = state.meeting,
    own = m.host_id === state.user.id;
  render(
    dialog,
    `<div class="meeting-options-heading"><h2 id="dialog-title">${t("약속 관리", "Manage meeting")}</h2><button type="button" class="meeting-options-close" data-action="close" aria-label="${t("닫기", "Close")}" title="${t("닫기", "Close")}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5 5 19 19M19 5 5 19"/></svg></button></div><p class="note">${t("약속 정보 삭제 예정", "Scheduled deletion of meeting details")}: ${timestamp(m.expires_at)} KST</p><div class="stack spaced">${own ? `${button(t("약속 설정 편집", "Edit meeting settings"), "edit-meeting")}${!m.participants_locked ? button(t("시간 수집 다시 시작", "Restart availability"), "reopen") : `<a class="button-link" href="#meeting-new/${m.project_id}">${t("새 약속 만들기", "Create a new meeting")}</a>`}${button(t("약속 삭제", "Delete meeting"), "delete-meeting", "", "danger")}` : m.status === "collecting" ? button(t("약속 탈퇴", "Leave meeting"), "leave", `data-scope="meeting" data-id="${m.id}"`, "danger") : ""}${attendanceMarkup(m)}</div>`,
  );
  dialog.showModal();
}
async function action(ev) {
  const b = ev.target.closest("[data-action]");
  if (!b || b.disabled) return;
  const a = b.dataset.action,
    id = Number(b.dataset.id),
    scope = b.dataset.scope;
  try {
    if (a === "choose-language") {
      document
        .querySelectorAll("[name=language]")
        .forEach((el) => (el.checked = el.value === b.dataset.language));
      return;
    }
    if (a === "share-copy") {
      const text = shareText(state.meeting);
      try {
        await navigator.clipboard.writeText(text);
        $("#share-status").textContent = t(
          "공유 내용을 복사했습니다.",
          "Meeting details copied.",
        );
      } catch {
        $("#share-status").textContent = t(
          "자동 복사가 불가능합니다. 아래 내용을 선택해 복사하세요.",
          "Automatic copy is unavailable. Select and copy the text below.",
        );
        $("#share-text").focus();
        $("#share-text").select();
      }
      return;
    }
    if (a === "edit-time") {
      state.editingConfirmedTime = state.meeting.id;
      state.tab = "results";
      nav(`#meeting/${state.meeting.id}/results`);
      return;
    }
    if (a === "toggle-steps") {
      const expanded = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", String(expanded));
      $(".meeting-top").classList.toggle("steps-expanded", expanded);
      return;
    }
    if (a === "schedule-view") {
      state.mobileScheduleView = b.dataset.view;
      applyMobileScheduleView();
      return;
    }
    if (a === "schedule-list") {
      state.mobileScheduleView = "list";
      applyMobileScheduleView();
      const list = $(".schedule-list");
      if (list) {
        list.open = true;
        list.scrollIntoView({ block: "start" });
        $("summary", list).focus({ preventScroll: true });
      }
      return;
    }
    if (a === "transfer-host") {
      const r = scope === "project" ? state.project : state.meeting;
      const candidates = r.members.filter((u) => u.id !== state.user.id);
      modal(
        t("방장 넘기기", "Transfer hosting"),
        `<p>${t("선택한 참여자에게 관리·삭제 권한을 넘기고 나는 일반 참여자로 남습니다. 그룹과 각 약속의 방장은 따로 변경합니다.", "The selected participant receives management and deletion rights. You remain a participant. Group and meeting hosts are transferred separately.")}</p>${select(
          t("새 방장", "New host"),
          "user_id",
          candidates.map((u) => [u.id, u.name]),
          "",
        )}<label class="row"><input type="checkbox" name="confirm" required>${t("권한 변경을 확인했습니다", "I confirm this change of permissions")}</label>`,
        async (v) => {
          await api(
            `/${scope === "project" ? "projects" : "meetings"}/${id}/transfer-host`,
            "POST",
            { user_id: Number(v.user_id), confirm: v.confirm === "on" },
          );
          await refresh();
          await route();
        },
        t("방장 넘기기", "Transfer hosting"),
      );
      return;
    }
    if (a === "open-schedule" || a === "add-entry") {
      if (a === "add-entry" && performance.now() < scheduleIgnoreClickUntil)
        return;
      const minute =
        b.dataset.minute === undefined ? 540 : Number(b.dataset.minute);
      scheduleDialog(
        {},
        {
          day: Number(b.dataset.day ?? 1),
          start: minute,
          end: Math.min(minute + (b.dataset.minute ? 30 : 60), 1440),
        },
      );
      return;
    }
    if (a === "edit-timetable") {
      state.returnMeetingId = state.meeting.id;
      nav("#presets");
      return;
    }
    if (a === "return-availability") {
      state.tab = "availability";
      nav(`#meeting/${state.returnMeetingId}/availability`);
      return;
    }
    if (a === "close") {
      dialog.close();
      return;
    }
    if (a === "set-language") {
      const nextLanguage = b.dataset.language;
      if (!["ko", "en"].includes(nextLanguage)) return;
      const menu = b.closest(".language-menu");
      if (menu) menu.open = false;
      if (nextLanguage === language) {
        $(".language-switch")?.focus();
        return;
      }
      const saved = [
          ...app.querySelectorAll(
            "form input[name],form select[name],form textarea[name]",
          ),
        ].map((el) => ({
          name: el.name,
          value: el.value,
          checked: el.checked,
          type: el.type,
        })),
        slots = new Set(selectedSlots),
        busy = new Set(busySlots),
        tab = state.tab;
      language = nextLanguage;
      try {
        localStorage.setItem("moa-language", language);
      } catch {}
      await route();
      for (const v of saved) {
        const el = [...app.querySelectorAll(`form [name="${v.name}"]`)].find(
          (candidate) => !["radio", "checkbox"].includes(v.type) || candidate.value === v.value,
        );
        if (el) {
          if (el.type !== "radio") el.value = v.value;
          if (el.type === "checkbox" || el.type === "radio")
            el.checked = v.checked;
        }
      }
      if (tab === "availability" && $("[data-slot]")) {
        selectedSlots = slots;
        busySlots = busy;
        updateSlots();
      }
      $(".language-switch")?.focus();
      return;
    }
    if (a === "menu") {
      if (matchMedia("(max-width:760px)").matches) {
        setMobileMenu(!state.mobileOpen);
      } else {
        state.collapsed = false;
        $(".layout").classList.remove("collapsed");
        $(".sidebar [data-action=collapse]")?.focus();
      }
      return;
    }
    if (a === "collapse") {
      if (matchMedia("(max-width:760px)").matches) {
        setMobileMenu(false);
        return;
      }
      state.collapsed = true;
      state.mobileOpen = false;
      $(".layout").classList.add("collapsed");
      $(".layout").classList.remove("mobile-open");
      $(".menu-button")?.setAttribute("aria-expanded", "false");
      $(".menu-button")?.focus();
      return;
    }
    if (a === "toggle-auth-password") {
      const input = document.getElementById(b.getAttribute("aria-controls"));
      if (!input) return;
      const visible = input.type === "password";
      input.type = visible ? "text" : "password";
      b.textContent = visible ? t("숨기기", "Hide") : t("보기", "Show");
      b.setAttribute("aria-label", visible ? t("비밀번호 숨기기", "Hide password") : t("비밀번호 보기", "Show password"));
      b.setAttribute("aria-pressed", String(visible));
      return;
    }
    if (a === "auth-switch") {
      login(!state.register);
      return;
    }
    if (a === "demo-login") {
      const authShell = $(".auth-shell");
      authShell.inert = true;
      b.disabled = true;
      try {
        state.user = (await api("/demo/start", "POST", {})).user;
        state.presetId = null;
        state.returnMeetingId = null;
        state.meeting = null;
        state.project = null;
        selectedSlots.clear();
        busySlots.clear();
        await refresh();
        nav("#groups");
      } catch (err) {
        $(".error").textContent = err.message;
        b.disabled = false;
      } finally {
        authShell.inert = false;
      }
      return;
    }
    if (a === "logout") {
      await api("/logout", "POST", {});
      endLocalSession();
      location.hash = "#groups";
      login(false);
      return;
    }
    if (a === "new-project") {
      nav("#group-new");
      return;
    }
    if (a === "new-meeting") {
      nav(`#meeting-new/${id || ""}`);
      return;
    }
    if (a === "join") {
      joinDialog();
      return;
    }
    if (a === "join-meeting") {
      await api(`/meetings/${id}/join`, "POST", {});
      await refresh();
      nav(`#meeting/${id}`);
      return;
    }
    if (a === "edit-project") {
      const p = state.project;
      modal(
        t("그룹 편집", "Edit group"),
        projectFields(p),
        async (v) => {
          await api(`/projects/${p.id}`, "PATCH", v);
          await refresh();
          await route();
        },
        t("저장", "Save"),
        button(
          t("그룹 삭제", "Delete group"),
          "delete-project",
          "",
          "ghost danger destructive-entry",
        ),
      );
      return;
    }
    if (a === "delete-project") {
      dialog.close();
      const p = state.project;
      namedDelete(
        t("그룹 삭제", "Delete group"),
        p.name,
        async (confirm_name) => {
          await api(`/projects/${p.id}`, "DELETE", { confirm_name });
          await refresh();
          nav("#groups");
        },
      );
      return;
    }
    if (a === "add-link") {
      linkDialog(scope, id);
      return;
    }
    if (a === "edit-link") {
      const s = currentLinks.find((x) => x.id === id);
      linkDialog(
        s.project_id ? "project" : "meeting",
        s.project_id || s.meeting_id,
        s,
      );
      return;
    }
    if (a === "delete-link") {
      confirmation(
        t("바로가기 삭제", "Delete shortcut"),
        t(
          "등록된 바로가기를 삭제할까요? 외부 원본은 삭제되지 않습니다.",
          "Remove this shortcut? The external resource will stay unchanged.",
        ),
        async () => {
          await api(`/shortcuts/${id}`, "DELETE");
          await route();
        },
      );
      return;
    }
    if (a === "invite") {
      const info = await api(`/invite-options?scope=${scope}&id=${id}`);
      modal(
        scope === "project"
          ? t("그룹 초대", "Invite to group")
          : t("약속 초대", "Invite to meeting"),
        `<p><strong>${bindValue(info.name)}</strong></p><dl class="invite-scope"><dt>${t("상대가 볼 수 있는 내용", "What invitees can access")}</dt><dd>${scope === "project" ? t("그룹 공통 바로가기, 참여자 목록, 약속 목록. 각 약속은 별도로 참여합니다.", "Shared group shortcuts, participants and meeting list. Join each meeting separately.") : t("그룹 밖 사람은 가입 확인 후 그룹 공통 자료·참여자·약속 목록과 이 약속에 접근합니다. 다른 약속에는 별도로 참여합니다.", "After confirming group membership, invitees can access shared resources, group participants, the meeting list and this meeting. Join other meetings separately.")}</dd></dl>${state.workspace.demo ? `<p class="meta">${t("체험용 초대 링크입니다. 다른 방문자는 이 체험 공간에 참여할 수 없습니다.", "This is a demo invitation. Other visitors cannot join this temporary workspace.")}</p>` : ""}<p class="invite-expiry meta">${t("링크 만료", "Link expires")}: ${timestamp(info.expires_at)} KST${info.existing ? ` · ${t("기존 링크", "Existing link")}` : ""}</p>`,
        async () => {
          setTimeout(
            () => invite(scope, id).catch((err) => toast(err.message)),
            0,
          );
        },
        t("초대 링크 확인·발급", "Get invitation link"),
      );
      return;
    }
    if (a === "reissue") {
      dialog.close();
      confirmation(
        t("초대 링크 재발급", "Reissue invitation"),
        t(
          "이전 URL은 즉시 사용할 수 없게 됩니다. 재발급할까요?",
          "The old link will stop working immediately. Reissue it?",
        ),
        async () => {
          const r = await api("/invites", "POST", {
            scope,
            id,
            regenerate: true,
          });
          setTimeout(
            () => invite(scope, id).catch((err) => toast(err.message)),
            0,
          );
          toast(
            t(`재발급 ${r.reissues}/5회`, `Reissued ${r.reissues}/5 times`),
          );
        },
      );
      return;
    }
    if (a === "members") {
      membersDialog(scope);
      return;
    }
    if (a === "remove-member" || a === "restore-member") {
      dialog.close();
      confirmation(
        a === "remove-member"
          ? t("참여자 내보내기", "Remove participant")
          : t("재참여 허용", "Allow rejoin"),
        a === "remove-member"
          ? scope === "project"
            ? t(
                "그룹과 모든 약속에서 내보냅니다. 정해진 시간·장소와 다른 참여자의 응답은 유지됩니다. 재참여 허용 전에는 돌아올 수 없습니다.",
                "Remove this person from the group and all its meetings. Their responses and departure areas are deleted; final decisions remain. Both group and meeting links are blocked until rejoining is allowed.",
              )
            : t(
                "이 약속에서만 내보냅니다. 정해진 시간·장소와 다른 참여자의 응답은 유지됩니다. 그룹 멤버 자격은 유지됩니다.",
                "Remove this person from this meeting only. Their responses and departure areas are deleted; final decisions and group membership remain.",
              )
          : t(
              "재참여 제한을 해제할까요? 확정된 약속에는 새로 참여할 수 없습니다.",
              "Lift the rejoining restriction? Confirmed meetings remain closed to new participants.",
            ),
        async () => {
          await api(
            `/${scope === "project" ? "projects" : "meetings"}/${id}/members/${Number(b.dataset.user)}${a === "restore-member" ? "/restore" : ""}`,
            a === "restore-member" ? "POST" : "DELETE",
            {},
          );
          await refresh();
          await route();
        },
      );
      return;
    }
    if (a === "attendance") {
      dialog.close();
      const m = state.meeting, attending = b.dataset.attending === "true";
      confirmation(attending ? t("불참 취소", "Restore attendance") : t("약속 불참", "Decline meeting"), t("그룹 가입과 정해진 시간·장소는 유지됩니다. 참여 상태만 바꿀까요?", "Group membership, time and place remain. Change only your attendance?"), async () => {
        await api(`/meetings/${m.id}/attendance`, "PUT", { attending, time_revision: m.time_revision });
        await refresh(); await route();
      });
      return;
    }
    if (a === "leave") {
      dialog.close();
      confirmation(
        t("탈퇴 확인", "Confirm leaving"),
        scope === "project"
          ? t(
              "그룹과 모든 약속에서 나갑니다. 정해진 시간·장소와 다른 참여자의 응답은 유지됩니다. 탈퇴할까요?",
              "Leave this group and all its meetings? Your responses and departure areas will be deleted; final decisions remain.",
            )
          : t(
              "이 약속에서 나갑니다. 정해진 시간·장소와 다른 참여자의 응답은 유지됩니다. 그룹 멤버 자격은 유지됩니다. 탈퇴할까요?",
              "Leave this meeting and delete your responses and departure areas? Your group membership and other meetings remain.",
            ),
        async () => {
          await api(
            `/${scope === "project" ? "projects" : "meetings"}/${id}/leave`,
            "POST",
            {},
          );
          await refresh();
          nav("#groups");
        },
        t("탈퇴", "Leave"),
      );
      return;
    }
    if (a === "create-schedule") {
      await api("/presets", "POST", { academic_year: new Date().getFullYear(), semester: "2" });
      await route();
      return;
    }
    if (a === "edit-entry") {
      const item = state.presets
        .find((p) => p.id === state.presetId)
        ?.entries.find((x) => x.id === id);
      if (item) scheduleDialog(item);
      return;
    }
    if (a === "delete-entry" || a === "cancel-delete-entry") {
      $("#entry-delete-confirm").hidden = a === "cancel-delete-entry";
      if (a === "delete-entry")
        $("[data-action=confirm-delete-entry]", dialog).focus();
      return;
    }
    if (a === "confirm-delete-entry") {
      const form = b.closest("form"),
        version = state.routeVersion;
      b.disabled = true;
      try {
        await api(`/entries/${id}`, "DELETE");
        if (version === state.routeVersion && dialog.contains(form))
          await route();
        if (dialog.contains(form)) dialog.close();
      } finally {
        b.disabled = false;
      }
      return;
    }
    if (a === "refresh-results") {
      await route();
      toast(t("최신 응답을 불러왔습니다.", "Responses updated."));
      return;
    }
    if (a === "discard-place-edit") {
      clearPlaceDraft(state.meeting);
      nav(`#meeting/${state.meeting.id}/final`);
      return;
    }
    if (a === "tab") {
      nav(`#meeting/${state.meeting.id}/${b.dataset.tab}`);
      return;
    }
    if (a === "date") {
      mobileDate = b.dataset.date;
      if ($("#heatmap-detail"))
        $("#heatmap-detail").textContent = t(
          "시간 칸을 선택해 가능한 사람과 불가능한 사람을 확인하세요.",
          "Select a time slot to see who is available or unavailable.",
        );
      document.querySelectorAll("[data-date]").forEach((el) => {
        el.classList.toggle("active", el.dataset.date === mobileDate);
        el.setAttribute("aria-pressed", String(el.dataset.date === mobileDate));
      });
      document
        .querySelectorAll("[data-day]")
        .forEach((el) =>
          el.classList.toggle("shown", el.dataset.day === mobileDate),
        );
      return;
    }
    if (a === "copy-preset") {
      const id = state.presets[0]?.id;
      if (!id) {
        toast(t("내 시간표를 먼저 만드세요.", "Create your schedule first."));
        return;
      }
      confirmation(
        t("내 일정 시간 제외하기", "Exclude my scheduled times"),
        t(
          "현재 선택을 바쁜 시간이 제외된 초안으로 바꿉니다. 확인 후 제출하세요.",
          "Replace your selection with a draft that excludes busy times. Review it before submitting.",
        ),
        async () => {
          const r = await api(`/meetings/${state.meeting.id}/draft`, "POST", {
            preset_id: id,
          });
          selectedSlots = new Set(
            r.slots.map((s) => slotKey(s.date, s.minute)),
          );
          busySlots = new Set(r.busy.map((s) => slotKey(s.date, s.minute)));
          updateSlots();
        },
      );
      return;
    }
    if (a === "clear-slots") {
      selectedSlots.clear();
      updateSlots();
      return;
    }
    if (a === "submit-slots") {
      const m = state.meeting;
      const version = state.routeVersion;
      const slots = [...selectedSlots].map((key) => {
        const [date, minute] = key.split("|");
        return { date, minute: Number(minute) };
      });
      const save = async () => {
        await api(`/meetings/${m.id}/response`, "PUT", {
          time_revision: m.time_revision,
          slots,
        });
        try {
          sessionStorage.removeItem(draftKey(m));
        } catch {}
        if (version !== state.routeVersion) return;
        state.tab = "response-sent";
        await refresh();
        await route();
      };
      if (!selectedSlots.size) {
        confirmation(
          t("참석 가능한 시간 없음", "No available times"),
          t(
            "선택한 시간이 없습니다. 참석 가능한 시간이 없다고 제출할까요?",
            "No slots are selected. Submit that you have no availability?",
          ),
          save,
        );
        return;
      }
      b.disabled = true;
      try {
        await save();
      } finally {
        b.disabled = false;
      }
      return;
    }
    if (a === "meeting-options") {
      meetingOptions();
      return;
    }
    if (a === "edit-meeting") {
      dialog.close();
      const m = state.meeting;
      modal(
        t("약속 설정 편집", "Edit meeting settings"),
        `${meetingFields(m)}<label class="row"><input type="checkbox" name="reset_responses">${t("후보 범위 변경 시 시간 응답 초기화에 동의합니다.", "I agree to clear responses if the candidate window changes.")}</label>`,
        async (v) => {
          await api(`/meetings/${m.id}`, "PATCH", {
            ...meetingData(v),
            reset_responses: v.reset_responses === "on",
          });
          await refresh();
          await route();
        },
      );
      return;
    }
    if (a === "delete-meeting") {
      dialog.close();
      const m = state.meeting;
      namedDelete(
        t("약속 삭제", "Delete meeting"),
        m.name,
        async (confirm_name) => {
          await api(`/meetings/${m.id}`, "DELETE", { confirm_name });
          await refresh();
          nav("#groups");
        },
        t(
          "확정 정보는 약속 종료 7일 후 삭제됩니다. 지금 삭제하면 확정된 시간·장소와 응답·기록이 즉시 삭제됩니다.",
          "Details are retained until 7 days after the meeting ends. Deleting now immediately removes the confirmed time, place, responses and history.",
        ),
      );
      return;
    }
    if (a === "reopen") {
      dialog.close();
      confirmation(
        t("시간 수집 다시 시작", "Restart availability"),
        t(
          "기존 시간 응답·출발 지역·확정 결과를 지우고 다시 시작할까요?",
          "Clear availability, departure areas and final decisions, then restart?",
        ),
        async () => {
          await api(`/meetings/${state.meeting.id}/reopen`, "POST", {
            reset_decisions: true,
          });
          state.tab = "availability";
          await refresh();
          await route();
        },
      );
      return;
    }
  } catch (err) {
    if (err.code === "stale_collection") {
      if (dialog.open) dialog.close();
      await route();
    }
    toast(err.message);
  }
}
app.addEventListener("click", action);
dialog.addEventListener("click", action);
async function accountView(kind, version) {
  const info = await api("/account");
  if (version !== state.routeVersion) return;
  const deletion = kind === "delete";
  const owns = info.owned.groups.length || info.owned.meetings.length;
  let body;
  if (!deletion) {
    body =
      info.provider === "google"
        ? `<p>${t("Google 계정의 비밀번호는 Google에서 변경하세요.", "Manage your Google password with Google.")}</p><a href="https://myaccount.google.com/security" target="_blank" rel="noopener noreferrer">${t("Google 계정 보안", "Google account security")}</a>`
        : `<form id="password-form" class="form-panel panel stack spaced">${field(t("현재 비밀번호 *", "Current password *"), "current_password", "", "password", 'required autocomplete="current-password"')}${field(t("새 비밀번호 *", "New password *"), "new_password", "", "password", 'required minlength="8" autocomplete="new-password"')}${field(t("새 비밀번호 확인 *", "Confirm new password *"), "confirmation", "", "password", 'required minlength="8" autocomplete="new-password"')}<p class="meta">${t("8자 이상으로 입력하세요. 변경하면 다른 기기의 로그인이 종료됩니다.", "Use at least 8 characters. Changing it signs out your other sessions.")}</p>${errorHtml}<button type="submit" class="primary">${t("비밀번호 변경", "Change password")}</button></form>`;
  } else if (owns) {
    body = `<p class="note spaced">${t("운영 중인 그룹과 약속의 방장을 넘기거나 자료를 삭제하세요. 회원 탈퇴로 다른 참여자의 자료가 자동 삭제되지는 않습니다.", "First transfer or delete the groups and meetings you host. Deleting your account does not automatically delete other participants’ resources.")}</p><ul class="owned-resources">${info.owned.groups.map((g) => `<li><a href="#group-members/${g.id}">${bindValue(g.name)} · ${t("그룹 방장 넘기기", "Transfer group hosting")}</a></li>`).join("")}${info.owned.meetings.map((m) => `<li><a href="#meeting/${m.id}/members">${bindValue(m.name)} · ${t("약속 방장 넘기기", "Transfer meeting hosting")}</a></li>`).join("")}</ul>`;
  } else {
    body = `<form id="delete-account-form" class="form-panel panel stack spaced"><p class="retention-warning">${t("계정과 개인 시간표, 내가 제출한 응답·출발 지역이 삭제되고 참여 중인 그룹과 약속에서 나갑니다. 되돌릴 수 없습니다.", "Your account, personal timetables, submitted responses and departure areas will be deleted. You will leave your groups and meetings. This cannot be undone.")}</p>${field(t("가입 이메일 확인 *", "Confirm account email *"), "confirm_email", "", "email", 'required autocomplete="email"')}${info.provider === "google" ? `${googleAuthSection("google-reauth")}<p class="meta">${t("가입한 Google 계정으로 다시 확인하세요.", "Verify the Google account you signed up with.")}</p>` : field(t("현재 비밀번호 *", "Current password *"), "password", "", "password", 'required autocomplete="current-password"')}${errorHtml}<button type="submit" class="danger" ${info.provider === "google" ? "disabled" : ""}>${t("계정 영구 삭제", "Permanently delete account")}</button></form>`;
  }
  shell(
    `<h1>${deletion ? t("회원 탈퇴", "Delete account") : t("비밀번호 변경", "Change password")}</h1><p class="meta tight">${bindValue(info.email)}</p>${body}`,
  );
  if ($("#password-form"))
    bindForm($("#password-form"), async (v) => {
      if (v.new_password !== v.confirmation)
        throw new Error(
          t("새 비밀번호가 일치하지 않습니다.", "New passwords do not match."),
        );
      const result = await api("/account/password", "PATCH", {
        current_password: v.current_password,
        new_password: v.new_password,
      });
      state.user = result.user;
      await route();
    });
  if ($("#delete-account-form")) {
    let credential = null;
    bindForm($("#delete-account-form"), async (v) => {
      await api("/account", "DELETE", { ...v, credential });
      try {
        const prefix = draftPrefix();
        Object.keys(sessionStorage)
          .filter((k) => k.startsWith(prefix))
          .forEach((k) => sessionStorage.removeItem(k));
      } catch {}
      state.user = null;
      state.register = false;
      state.returnMeetingId = null;
      state.meeting = null;
      state.project = null;
      nav("#home");
    });
    if (info.provider === "google") {
      const status = $("#google-reauth-status");
      if (!info.google_client_id) {
        status.textContent = t(
          "Google 재인증이 연결되지 않았습니다. 연결 후 다시 시도하세요.",
          "Google reauthentication is not configured. Try again after it is connected.",
        );
        return;
      }
      await mountGoogleAuth(
        "google-reauth",
        info.google_client_id,
        () => version === state.routeVersion,
        async (token) => {
          credential = token;
          $("#delete-account-form button[type=submit]").disabled = false;
          status.textContent = t(
            "Google 계정을 선택했습니다. 이메일을 입력하면 서버에서 본인 확인 후 탈퇴합니다.",
            "Google account selected. Enter your email; the server will verify your identity before deleting your account.",
          );
        },
      );
    }
  }
}

function settingsView() {
  shell(
    `<h1>${t("표시 언어", "Display language")}</h1><p class="meta tight">${t("한국어와 영어 중 표시 언어를 선택하세요.", "Choose Korean or English for the app.")}</p><form id="settings-form" class="panel stack spaced"><h2>${t("언어 선택", "Choose language")}</h2><fieldset class="language-choices"><legend class="sr-only">${t("표시 언어", "Display language")}</legend>${[
      ["ko", "한국어"],
      ["en", "English"],
    ]
      .map(
        ([v, label]) =>
          `<label><input type="radio" name="language" value="${v}" ${language === v ? "checked" : ""}><span>${label}</span></label>`,
      )
      .join(
        "",
      )}</fieldset><p class="note">${t("다음 방문에도 유지됩니다. 그룹·약속 이름, 설명, 바로가기 이름은 번역하지 않습니다.", "Your choice is remembered. Group and meeting names, descriptions and shortcut names stay in their original language.")}</p>${errorHtml}<div><button type="submit" class="primary">${t("선택한 언어 저장", "Save selected language")}</button></div></form><section class="panel spaced"><h2>${t("원문을 유지하는 데이터", "Content kept in its original language")}</h2><p class="tight">${bindValue(sidebarGroups()[0]?.name || t("그룹 이름", "Group name"))}</p><p>${bindValue(state.workspace.meetings[0]?.name || t("약속 이름", "Meeting name"))}</p></section>`,
  );
  bindForm($("#settings-form"), async (v) => {
    language = v.language === "en" ? "en" : "ko";
    try {
      localStorage.setItem("moa-language", language);
    } catch {}
    await route();
    append(
      $("#settings-form"),
      `<p role="status">${t("한국어로 저장했습니다.", "English saved.")}</p>`,
    );
  });
}
let lastMeetingId = null;
async function route(fromHash = false) {
  const version = ++state.routeVersion;
  state.mobileOpen = false;
  document.body.classList.remove("menu-open");
  if (!state.user) {
    login();
    return;
  }
  const [page, id, stage] = (location.hash || "#home").slice(1).split("/");
  if (
    page !== "presets" &&
    !(page === "meeting" && Number(id) === state.returnMeetingId)
  )
    state.returnMeetingId = null;
  if (page === "meeting" && fromHash) state.tab = stage || "default";
  if (page === "meeting" && lastMeetingId !== id) {
    state.tab = stage || "default";
    lastMeetingId = id;
  }
  try {
    if (["home", "projects", "groups", ""].includes(page)) projectsView();
    else if (["project-new", "group-new"].includes(page)) newGroupView();
    else if (page === "meeting-new") await newMeetingView(Number(id), version);
    else if (["project", "group"].includes(page))
      await projectView(id, version);
    else if (page === "meeting") await meetingView(id, version);
    else if (page === "presets") await presetView(version);
    else if (page === "settings") settingsView();
    else if (page === "account") await accountView(id, version);
    else if (page === "group-members")
      await groupSubView(id, "members", version);
    else if (page === "group-links") await groupSubView(id, "links", version);
    else if (page === "link-edit") linkEditorView();
    else if (page === "join") await invitePreviewView(id, version);
    else projectsView();
  } catch (err) {
    if (version !== state.routeVersion) return;
    if (err.status === 401) {
      state.user = null;
      login();
    } else
      shell(
        `<h1>${t("화면을 불러오지 못했어요", "Unable to open this page")}</h1><p class="spaced">${bindValue(err.message)}</p><a href="#groups">${t("그룹으로 돌아가기", "Back to groups")}</a>`,
      );
  }
}
document.addEventListener("click", (event) => {
  document.querySelectorAll(".language-menu[open]").forEach((menu) => {
    if (!menu.contains(event.target)) menu.open = false;
  });
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const menu = document.querySelector(".language-menu[open]");
  if (menu) {
    menu.open = false;
    menu.querySelector("summary").focus();
    event.preventDefault();
  }
});
window.addEventListener("hashchange", () => route(true));
(async () => {
  try {
    state.user = (await api("/me")).user;
    await refresh();
    await route();
  } catch (error) {
    if (error.status === 401) clearOtherDemoDrafts();
    login();
  }
})();
