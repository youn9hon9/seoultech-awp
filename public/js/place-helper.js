"use strict";
window.MoaPlaceHelper = (() => {
  function mount(
    target,
    { m, own, api, t, field, select, bindForm, provinces, toast },
  ) {
    const { render, bindValue: b } = window.MoaView;
    let data,
      selection,
      busy = false;
    const endpoint = `/meetings/${m.id}/place-helper`;
    const act = (label, action, css = "", disabled = false) =>
      `<button type="button" data-helper="${action}" class="${css}" ${disabled ? "disabled" : ""}>${b(label)}</button>`;
    const error = '<p class="error" role="alert"></p>';
    const version = () => ({
      time_revision: m.time_revision,
      generation: data.generation,
      revision: data.revision,
    });
    const sources = (items) =>
      `<ul class="helper-sources">${items.map((s, i) => `<li><a href="${b(s.url)}" target="_blank" rel="noopener noreferrer">${b(s.title || `${t("출처", "Source")} ${i + 1}`)}</a></li>`).join("")}</ul>`;
    async function reload() {
      const next = await api(endpoint);
      if (!target.isConnected) return;
      data = next;
      draw();
    }
    function draw() {
      if (!data.enabled) {
        render(
          target,
          `<div class="helper-intro"><p>${t("출발 주소에서 약속 시간까지의 이동을 비교합니다. 주소는 조율하는 동안만 임시로 사용합니다.", "Compare travel from departure addresses at the meeting time. Addresses are used temporarily during coordination.")}</p>${own ? act(t("도우미 시작", "Start helper"), "start", "primary") : `<p class="meta">${t("방장이 도우미를 시작하면 출발 지역을 입력할 수 있습니다.", "You can enter a departure area after the host starts the helper.")}</p>`}</div>${error}`,
        );
        return;
      }

      const origin = data.my_origin,
        result = data.result,
        spaces = result?.spaces;
      render(
        target,
        `${data.demo ? `<p class="note">${t("데모 참여자의 출발지는 공개 기관 주소로 구성한 예시입니다. 내 주소와 만날 장소는 자유롭게 변경할 수 있습니다.", "Demo participants use public addresses as examples. You can change your departure and the meeting place.")}</p>` : ""}
        <div class="between"><h3>${t("내 출발 주소", "My departure address")}</h3>${act(t("응답 새로고침", "Refresh responses"), "refresh", "ghost small")}</div>
        <p class="meta">${t("주소는 나만 볼 수 있고 Google 지도·교통 조회에 사용됩니다. DB에는 저장하지 않으며 확정·시간 변경·도우미 종료·서버 재시작 또는 2시간 후 삭제됩니다.", "Your address is private and sent to Google for map and transit queries. It is not saved in the database and is cleared on confirmation, time change, helper closure, server restart or after two hours.")}</p>
        ${origin ? `<p class="helper-origin"><strong>${b(origin.point.address)}</strong>${act(t("내 출발지 삭제", "Remove my departure"), "remove-origin", "ghost small")}</p>` : ""}
        ${
          !data.configured.maps
            ? `<p role="status">${t("이동 경로 서비스를 준비 중입니다. 장소를 직접 입력할 수 있습니다.", "The route service is not configured. You can enter a place directly.")}</p>`
            : `<section class="helper-origin-edit" aria-label="${t("출발 주소 입력·변경", "Enter or change departure address")}"><form id="helper-origin-search" class="stack" autocomplete="off">${field(t("출발 주소", "Departure address"), "address", "", "text", 'required minlength="4" maxlength="200" autocomplete="off" placeholder="예: 서울 마포구 성산로 128"')}<p class="meta">${t("도로명과 건물 번호를 입력한 뒤 지도에서 확인하세요. 동·호수는 필요하지 않습니다.", "Enter the street and building number, then check the map. Apartment or unit numbers are unnecessary.")}</p>${error}<button type="submit">${t("주소 찾기", "Find address")}</button></form><div id="helper-point-options"></div></section>`
        }
        <p class="helper-response-count">${b(t(`${data.total}명 중 ${data.submitted}명 출발지 입력`, `${data.submitted} of ${data.total} departure points submitted`))}</p>
        ${own ? `<section class="helper-step"><h3>${t("만남 지역 추천", "Suggested meeting areas")}</h3><p class="meta">${t("모든 참여자의 출발지가 모이면 예상 이동 시간과 환승을 비교합니다.", "Once everyone enters a departure point, compare travel times and transfers.")}</p><div class="helper-actions">${act(t("만남 지역 추천받기", "Find meeting areas"), "regions", "primary", data.submitted < data.total)}${act(t("도우미 종료", "End helper"), "stop", "ghost small")}</div><div id="helper-stop" hidden><p>${t("모든 출발지와 추천 결과를 삭제하고 직접 장소를 입력할까요?", "Delete all departure points and recommendations and enter a place directly?")}</p>${act(t("삭제하고 종료", "Delete and end"), "confirm-stop", "danger")}${act(t("취소", "Cancel"), "cancel-stop")}</div></section>` : `<p class="meta">${t("방장이 응답을 모아 지역과 공간을 추천받습니다.", "The host can request area and venue suggestions from the submitted responses.")}</p>`}
        ${
          result
            ? `<p class="meta">${b(t(`입력된 ${result.submitted}명 기준 · 확정 시간 도착 예상 · 입력 주소에서 이동`, `Based on ${result.submitted} responses · Arrival at the confirmed time · Travel from submitted addresses`))}</p><p class="meta">${t("주소에서의 도보 구간과 대중교통 이동을 포함합니다. 운행 일정에 따라 결과가 달라질 수 있습니다.", "Includes walking and transit from the submitted address. Transit schedules may change.")}</p><div class="helper-areas">${result.areas
                .map(
                  (a, i) =>
                    `<article class="helper-area"><h3>${b(`${i + 1}. ${a.name}`)}</h3><p class="helper-travel">${b(t(`평균 ${a.average_minutes}분 · 가장 긴 이동 ${a.max_minutes}분`, `Average ${a.average_minutes} min · Longest ${a.max_minutes} min`))}</p><p class="meta">${b(t(`평균 환승 ${a.average_transfers}회 · 평균 이동에 최대 이동 부담과 환승을 함께 고려`, `Average ${a.average_transfers} transfers · Ranked by average travel, longest trip and transfers`))}</p>${
                      a.my_route
                        ? `<p>${b(t(`내 예상 이동 ${a.my_route.minutes}분 · 환승 ${a.my_route.transfers}회`, `My estimated trip: ${a.my_route.minutes} min · ${a.my_route.transfers} transfers`))}</p><p class="meta">${b(
                            a.my_route.same_point
                              ? t(
                                  "같은 위치입니다.",
                                  "The location is the same.",
                                )
                              : a.my_route.lines
                                  .map((l) => l.name)
                                  .filter(Boolean)
                                  .join(" → "),
                          )}</p>`
                        : ""
                    }${a.url ? `<a href="${b(a.url)}" target="_blank" rel="noopener noreferrer">${t("지도에서 보기", "View on map")}</a>` : ""}</article>`,
                )
                .join(
                  "",
                )}</div><p class="meta">${data.offline ? t("이동 시간은 오프라인 예시입니다.", "Travel times are offline examples.") : '<span class="maps-attribution" translate="no">Google Maps</span>'}</p>`
            : ""
        }
        ${
          own && result
            ? `<section class="helper-step"><details ${spaces ? "" : "open"}><summary>${t("공간 검색 조건", "Venue search preferences")}</summary>${
                data.configured.search
                  ? `<form id="helper-space-search" class="stack">${select(
                      t("검색할 지역 *", "Area *"),
                      "area_id",
                      result.areas.map((a) => [a.id, a.name]),
                      spaces?.area_id || result.areas[0].id,
                    )}${select(
                      t("공간 종류 *", "Space type *"),
                      "kind",
                      [
                        ["cafe", t("카페", "Cafe")],
                        [
                          "meeting_room",
                          t("대여 공간", "Rentable meeting space"),
                        ],
                        ["either", t("모두", "Either")],
                      ],
                      spaces?.kind || "cafe",
                    )}${field(t("1인당 예산 상한 (원, 0은 제한 없음)", "Budget per person (KRW; 0 for no limit)"), "budget", spaces?.budget || 0, "number", 'required min="0" max="1000000" step="1000"')}${field(t("원하는 조건 (선택)", "Preferences (optional)"), "needs", spaces?.needs || "", "text", 'maxlength="300"')}<p class="meta">${t("후보 지역·집계된 이동 정보·인원·약속 시간·조건으로 웹검색합니다. 개인별 출발지와 시간표는 AI에 보내지 않습니다.", "Web search uses the candidate area, aggregate travel information, headcount, meeting time and preferences. Individual departure points and schedules are not sent to AI.")}</p>${error}<button type="submit" class="primary">${t("웹에서 공간 추천받기", "Find venues on the web")}</button></form>`
                  : `<p role="status">${t("웹검색 서비스를 준비 중입니다. 추천 지역에서 장소를 직접 입력하세요.", "Web search is not configured. Enter a place in a suggested area directly.")}</p>`
              }</details></section>`
            : ""
        }
        ${spaces ? `<section class="helper-step"><h3>${t("웹검색 공간 후보", "Venues from web search")}</h3><p class="meta">${t("영업시간·좌석·예약 가능 여부는 방문 전에 확인하세요. 후기는 작성자의 의견입니다.", "Check opening hours, seats and booking availability before visiting. Reviews reflect their authors’ opinions.")}</p><div class="helper-venues">${spaces.venues.map((v, i) => `<article class="helper-venue"><h3>${b(v.name)}</h3><p class="meta">${b(v.address)}</p><p>${b(v.reason)}</p>${v.cautions ? `<p class="meta">${b(v.cautions)}</p>` : ""}${sources(v.sources)}${own ? `<button type="button" data-helper="choose" data-index="${i}">${t("지도에서 선택", "Select on map")}</button>` : ""}</article>`).join("")}</div>${spaces.has_attribution ? '<div id="helper-search-attribution"></div>' : ""}</section>` : ""}
        <p id="helper-status" role="status" aria-live="polite"></p>${error}`,
      );
      const search = target.querySelector("#helper-origin-search");
      if (search)
        bindForm(search, async (values) => {
          selection = await api(endpoint + "/points", "POST", {
            ...version(),
            ...values,
          });
          if (!target.isConnected) return;
          const pointTarget = target.querySelector("#helper-point-options");
          render(
            pointTarget,
            `<div id="origin-address-map" class="place-map origin-address-map"></div><form id="helper-point-form" class="stack">${select(
              t("검색된 주소 확인", "Check the matching address"),
              "point_id",
              selection.points.map((p) => [p.id, `${p.name} · ${p.address}`]),
              selection.points[0].id,
            )}<p class="meta">${t("지도에서 주소 위치를 확인한 뒤 사용하세요. AI에는 이 주소를 보내지 않습니다.", "Check the address on the map before using it. This address is not sent to AI.")}</p>${error}<button type="submit">${t("내 출발지로 사용", "Use as my departure")}</button></form>`,
          );
          let addressMap;
          const chooseAddress = (p) => {
            const input = pointTarget.querySelector("[name=point_id]");
            if (input) {
              input.value = p.id;
              addressMap?.setPoints(selection.points, p.id);
            }
          };
          window.MoaMaps.mount(
            pointTarget.querySelector("#origin-address-map"),
            { t, points: selection.points, select: chooseAddress },
          ).then((map) => (addressMap = map));
          pointTarget.querySelector("[name=point_id]").onchange = (ev) =>
            addressMap?.setPoints(selection.points, ev.target.value);
          bindForm(pointTarget.querySelector("form"), async (values) => {
            await api(endpoint + "/origin", "PUT", {
              ...version(),
              ...values,
              token: selection.token,
            });
            selection = null;
            if (target.isConnected) await reload();
          });
          pointTarget.querySelector("select").focus();
        });
      const form = target.querySelector("#helper-space-search");
      if (form)
        bindForm(form, async (values) => {
          await work(
            t(
              "검색 자료를 확인하는 중입니다…",
              "Searching and checking sources…",
            ),
            async () => {
              await api(endpoint + "/spaces", "POST", {
                ...version(),
                ...values,
              });
              await reload();
            },
          );
        });
      if (spaces?.has_attribution) {
        const frame = document.createElement("iframe");
        frame.title = t("Google 검색 제안", "Google search suggestions");
        frame.setAttribute(
          "sandbox",
          "allow-popups allow-popups-to-escape-sandbox",
        );
        frame.referrerPolicy = "no-referrer";
        frame.src = `/api${endpoint}/attribution`;
        target.querySelector("#helper-search-attribution").append(frame);
      }
    }
    async function work(message, fn) {
      if (busy) return;
      busy = true;
      target.inert = true;
      const status = target.querySelector("#helper-status");
      if (status) status.textContent = message;
      try {
        await fn();
      } finally {
        busy = false;
        target.inert = false;
        if (status?.isConnected) status.textContent = "";
      }
    }
    target.onclick = async (ev) => {
      const button = ev.target.closest("[data-helper]");
      if (!button || busy) return;
      const action = button.dataset.helper;
      const previousLabel = button.textContent;
      const error = target.querySelector(":scope > .error");
      if (error) error.textContent = "";
      try {
        if (action === "stop" || action === "cancel-stop") {
          target.querySelector("#helper-stop").hidden =
            action === "cancel-stop";
          return;
        }
        if (action === "choose") {
          const venue = data.result.spaces.venues[Number(button.dataset.index)];
          const form = document.querySelector("#place-form");
          if (!venue || !form) return;
          form.dispatchEvent(
            new CustomEvent("venue-selected", { detail: venue }),
          );
          return;
        }
        button.textContent = t("처리 중…", "Working…");
        button.disabled = true;
        await work(t("처리 중입니다…", "Working…"), async () => {
          if (action === "start")
            await api(endpoint, "POST", { time_revision: m.time_revision });
          if (action === "confirm-stop")
            await api(endpoint, "DELETE", version());
          if (action === "remove-origin")
            await api(endpoint + "/origin", "DELETE", version());
          if (action === "regions")
            await api(endpoint + "/regions", "POST", version());
          await reload();
        });
      } catch (err) {
        if (target.isConnected) {
          const error = target.querySelector(":scope > .error");
          if (error) error.textContent = err.message;
        }
      } finally {
        if (button.isConnected) {
          button.textContent = previousLabel;
          button.disabled = false;
        }
      }
    };
    return reload().catch((err) => {
      if (target.isConnected) target.textContent = err.message;
    });
  }
  return { mount };
})();
