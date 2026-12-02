function fail(status, ko, en, details = {}) {
  const error = new Error(ko);
  error.status = status;
  error.english = en || ko;
  Object.assign(error, details);
  throw error;
}
function text(value, label = "입력값", max = 80, optional = false) {
  if (optional && (value === undefined || value === "")) return "";
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    fail(
      400,
      `${label}: 1~${max}자로 입력해 주세요.`,
      `Enter a non-empty value of up to ${max} characters.`,
    );
  return value.trim();
}
function int(v, min, max) {
  if (!Number.isSafeInteger(v) || v < min || v > max)
    fail(400, "숫자 또는 시간을 확인해 주세요.", "Check the number or time.");
  return v;
}
function date(v) {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString().slice(0, 10) !== v
  )
    fail(400, "날짜를 확인해 주세요.", "Enter a valid date.");
  return v;
}
function url(v, optional = false) {
  if (optional && !v) return "";
  try {
    const u = new URL(v);
    if (
      typeof v !== "string" ||
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      v.length > 2000
    )
      throw 0;
    return u.href;
  } catch {
    fail(
      400,
      "https로 시작하는 올바른 URL을 입력해 주세요.",
      "Enter a valid HTTPS URL.",
    );
  }
}
function choice(v, options) {
  if (!options.includes(v))
    fail(400, "선택값을 확인해 주세요.", "Choose a valid option.");
  return v;
}
function hours(start, end) {
  int(start, 0, 1410);
  int(end, 30, 1440);
  if (start >= end)
    fail(
      400,
      "종료 시간은 시작 시간보다 늦어야 합니다.",
      "End time must be later than start time.",
      { field: "end" },
    );
  if (start % 30 || end % 30)
    fail(
      400,
      "같은 날의 시작·종료 시간을 30분 단위로 입력해 주세요.",
      "Use 30-minute intervals, ending after the start on the same day.",
      { field: start % 30 ? "start" : "end" },
    );
  return [start, end];
}
module.exports = { fail, text, int, date, url, choice, hours };
