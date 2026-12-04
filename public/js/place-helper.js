"use strict";
window.MoaPlaceHelper = (() => {
  function mount(
    target,
    { m, own, api, t, field, select, bindForm, provinces, toast, onAreaConfirmed },
  ) {
    const { render, bindValue: b } = window.MoaView;
    let data,
      selection,
      selectedAreaId,
      customSelected = false,
      regionDetailsOpen = false,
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
    const steps = (active) => {
      const labels = [
        t("출발지 입력", "Departure points"),
        t("지역 결정", "Choose an area"),
        t("장소 후보", "Venue options"),
        t("장소 확정", "Confirm place"),
      ];
      return `<ol class="helper-progress" aria-label="${t("장소 조율 단계", "Place coordination steps")}">${labels.map((label, index) => `<li class="${index + 1 === active ? "current" : index + 1 < active ? "done" : "upcoming"}" ${index + 1 === active ? 'aria-current="step"' : ""}><span class="helper-progress-dot">${index + 1}</span><span>${label}</span></li>`).join("")}</ol>`;
    };
    const reviewUrl = (venue) =>
      venue.url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([venue.name, venue.address].filter(Boolean).join(" "))}`;
    const venueEvidence = (venue) => `<div class="venue-evidence"><p>${b(venue.reason || t("추천 근거를 확인할 수 없습니다.", "Recommendation evidence unavailable."))}</p><p class="meta">${b(venue.cautions || t("영업·좌석·예약 가능은 매장에 확인하세요.", "Check hours, seating and reservations with the venue."))}</p>${venue.evidence ? `<p class="meta">Google Maps · ${b(t("조회 시각", "Checked at"))}: ${b(new Date(venue.evidence.checked_at).toISOString())}</p><details><summary>${t("관련 리뷰·출처 확인", "Relevant reviews and sources")}</summary><p class="meta">${t("Google Maps가 반환한 관련성순 리뷰 중 모임 관련 주제를 언급한 일부입니다. 전체 리뷰가 아니며 긍정·부정 의견을 모두 포함할 수 있습니다.", "A subset of relevance-sorted reviews returned by Google Maps mentioning meeting-related topics. This is not the full review set and may include positive or negative opinions.")}</p>${venue.evidence.reviews.map(review=>`<blockquote><p>${b(review.text)}</p><footer>${review.author_url ? `<a href="${b(review.author_url)}" target="_blank" rel="noopener noreferrer">${b(review.author)}</a>` : b(review.author || t("작성자 정보 없음", "Author unavailable"))} · ${b(review.published_at)} ${review.url ? `<a href="${b(review.url)}" target="_blank" rel="noopener noreferrer">${t("원문 리뷰", "Original review")}</a>` : ""}</footer></blockquote>`).join("")}<ul>${(venue.sources||[]).map(source=>`<li><a href="${b(source.url)}" target="_blank" rel="noopener noreferrer">${b(source.title)}</a></li>`).join("")}${(venue.attributions||[]).map(a=>`<li>${a.url?`<a href="${b(a.url)}" target="_blank" rel="noopener noreferrer">${b(a.name)}</a>`:b(a.name)}</li>`).join("")}</ul><a href="https://support.google.com/contributionpolicy/answer/7400114" target="_blank" rel="noopener noreferrer">${t("Google Maps 리뷰 정책", "Google Maps review policy")}</a></details>` : `<p class="meta">${t("데모 예시: 실제 영업·평점·리뷰 검증 결과가 아닙니다.", "Demo example: not a live verification of hours, ratings or reviews.")}</p>`}</div>`;
    const lineBadges = (lines) =>
      lines?.length ? `<span class="subway-lines" aria-label="${b(t(`지하철 ${lines.join("·")}호선`, `Subway lines ${lines.join(", ")}`))}">${lines.map((line) => `<span class="subway-line subway-line-${line}" aria-hidden="true">${line}</span>`).join("")}</span>` : "";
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
          `${steps(1)}<div class="helper-intro"><p>${t("출발 주소에서 약속 시간까지의 이동을 비교합니다. 주소는 조율하는 동안만 임시로 사용합니다.", "Compare travel from departure addresses at the meeting time. Addresses are used temporarily during coordination.")}</p>${own ? act(t("도우미 시작", "Start helper"), "start", "primary") : `<p class="meta">${t("방장이 도우미를 시작하면 출발지를 입력할 수 있습니다.", "You can enter a departure point after the host starts the helper.")}</p>`}</div>${error}`,
        );
        return;
      }

      const origin = data.my_origin,
        result = data.result,
        spaces = result?.spaces,
        active = !origin || data.submitted < data.total ? 1 : spaces ? 3 : 2;
      if (!result) customSelected = false;
      if (result && !customSelected && !result.areas.some((area) => area.id === selectedAreaId))
        selectedAreaId = spaces?.area_id || result.preferred_area_id || result.areas[0]?.id;
      const originForm = data.absent ? `<p class="meta">${t("불참 상태입니다. 참여 현황에서 불참을 취소하면 출발지를 입력할 수 있습니다.", "You are not attending. Restore attendance to enter a departure address.")}</p>` : data.configured.maps
        ? `<form id="helper-origin-search" class="stack" autocomplete="off">${field(t("출발 주소", "Departure address"), "address", "", "text", 'required minlength="4" maxlength="200" autocomplete="off" placeholder="예: 서울 마포구 성산로 128"')}<p class="meta">${t("도로명과 건물 번호를 입력한 뒤 지도에서 확인하세요.", "Enter the street and building number, then check the map.")}</p>${error}<button type="submit">${t("주소 찾기", "Find address")}</button></form><div id="helper-point-options"></div>`
        : `<p role="status">${t("이동 경로 서비스를 준비 중입니다. 장소를 직접 입력할 수 있습니다.", "The route service is not configured. You can enter a place directly.")}</p>`;
      const areaCards = result
        ? `<div class="helper-areas" role="group" aria-label="${t("만날 지역 선택", "Choose a meeting area")}">${result.areas.map((area) => `<button type="button" class="helper-area" data-helper="area" data-area-id="${b(area.id)}" aria-pressed="${!customSelected && area.id === selectedAreaId}"><span class="helper-area-title"><strong>${b(area.name)}</strong>${lineBadges(area.lines)}</span><span class="helper-area-detail">${b(t(`평균 ${area.average_minutes}분 · 최장 ${area.max_minutes}분`, `Average ${area.average_minutes} min · Longest ${area.max_minutes} min`))}</span>${area.my_route ? `<small>${b(t(`내 이동 약 ${area.my_route.minutes}분`, `My trip: about ${area.my_route.minutes} min`))}</small>` : ""}</button>`).join("")}${own && data.configured.maps ? `<button type="button" class="helper-area helper-area-custom" data-helper="custom-area" aria-pressed="${customSelected}"><span class="helper-area-title"><strong>${t("다른 지역 찾기", "Find another area")}</strong></span><span class="helper-area-detail">${t("원하는 서울 역이나 지역을 검색하세요.", "Search for a Seoul station or area.")}</span></button>` : ""}</div><p class="helper-attribution">${data.offline ? t("이동 시간은 시연 예시입니다.", "Travel times are demo examples.") : '<span class="maps-attribution" translate="no">Google Maps</span>'}</p>`
        : "";
      const areaActions = own && result && !customSelected
        ? `<form id="helper-space-search" class="helper-region-actions"><input type="hidden" name="area_id" value="${b(selectedAreaId)}">${act(t("지역만 정하고 완료", "Finish with area only"), "confirm-area", "helper-area-confirm")}<button type="submit" class="primary" ${data.configured.search ? "" : "disabled"}>${t("이 지역에서 장소 찾기", "Find venues in this area")}</button>${error}</form>`
        : "";
      const customAreaForm = own && result && customSelected && data.submitted === data.total && data.configured.maps
        ? `<form id="helper-custom-area" class="helper-custom-area">${field(t("서울 역·지역 검색", "Search Seoul station or area"), "query", "", "text", 'required minlength="2" maxlength="60" placeholder="예: 성수역, 홍대입구역"')}${error}<button type="submit">${t("지역 추가", "Add area")}</button></form>`
        : "";
      render(
        target,
        `${steps(active)}${data.demo ? `<p class="note">${t("데모 출발지는 공개 기관 주소를 사용합니다.", "Demo departures use public institution addresses.")}</p>` : ""}
        <section class="helper-stage-section" aria-label="${t("출발지 입력", "Departure points")}">
          <div class="between"><h3>${t("내 출발지", "My departure")} <span class="helper-count">${b(t(`${data.submitted}/${data.total}명`, `${data.submitted}/${data.total}`))}</span></h3>${act(t("새로고침", "Refresh"), "refresh", "ghost small")}</div>
          ${origin ? `<p class="helper-origin-address">${b(origin.point.address)}</p>` : ""}
          <details class="helper-edit-details" ${origin ? "" : "open"}><summary>${origin ? t("변경·삭제", "Change or remove") : t("출발지 입력", "Enter departure")}</summary>${originForm}${origin ? act(t("출발지 삭제", "Remove departure"), "remove-origin", "ghost small") : ""}</details>
          ${!origin ? `<p class="meta">${t("주소는 다른 참여자에게 보이지 않으며 Google 지도·경로 조회에만 임시 사용됩니다.", "Your address stays private and is used temporarily for Google Maps and routes.")}</p>` : ""}
        </section>
        ${own ? `<section class="helper-stage-section" aria-label="${t("지역 결정", "Choose an area")}"><div class="between"><h3>${t("만날 지역", "Meeting area")}</h3>${act(t("도우미 종료", "End helper"), "stop", "ghost small")}</div>${result && spaces ? `<p class="helper-chosen-area">${b(result.areas.find((area) => area.id === spaces.area_id)?.name || "")}${lineBadges(result.areas.find((area) => area.id === spaces.area_id)?.lines)}</p><details class="helper-region-details" ${regionDetailsOpen ? "open" : ""}><summary>${t("지역 변경", "Change area")}</summary>${areaCards}${customAreaForm}${areaActions}</details>` : result ? `${areaCards}${customAreaForm}${areaActions}` : `<p class="meta">${t("모든 참여자의 출발지가 모이면 이동 시간을 비교할 수 있습니다.", "Compare travel times after everyone submits a departure point.")}</p>${act(t("지역 후보 보기", "Show meeting areas"), "regions", "primary", data.submitted < data.total)}${customAreaForm}`}
          <div id="helper-stop" hidden><p>${t("모든 출발지와 추천 결과를 삭제하고 직접 장소를 입력할까요?", "Delete all departure points and recommendations and enter a place directly?")}</p>${act(t("삭제하고 종료", "Delete and end"), "confirm-stop", "danger")}${act(t("취소", "Cancel"), "cancel-stop")}</div></section>` : `<p class="meta">${result ? t("방장이 지역과 장소 후보를 확인하고 있습니다.", "The host is reviewing areas and venues.") : t("모든 참여자가 출발지를 입력하면 방장이 지역을 고릅니다.", "The host chooses an area after everyone submits a departure point.")}</p>`}
        ${own && result && !data.configured.search ? `<p role="status">${t("장소 검색 서비스를 준비 중입니다. 직접 장소를 입력할 수 있습니다.", "Venue search is not configured. You can enter a place directly.")}</p>` : ""}
        ${spaces ? `<section class="helper-stage-section" aria-label="${t("장소 후보", "Venue options")}"><h3>${t("장소 후보", "Venue options")}</h3>${spaces.unverified_count || spaces.unavailable_count ? `<p class="meta">${b(t(`연결·근거 확인 실패 ${spaces.unverified_count || 0}개, 영업시간 불일치 ${spaces.unavailable_count || 0}개 후보를 제외했습니다.`, `Excluded ${spaces.unverified_count || 0} unverified candidates and ${spaces.unavailable_count || 0} with conflicting hours.`))}</p>` : ""}<div class="helper-venues">${spaces.venues.map((venue, index) => `<article class="helper-venue"><div><h4>${b(venue.name)}</h4><p>${b(venue.address || t("주소 확인 필요", "Address needs checking"))}</p></div>${venueEvidence(venue)}<div class="helper-venue-actions"><a href="${b(reviewUrl(venue))}" target="_blank" rel="noopener noreferrer">${t("지도·리뷰 보기", "Map and reviews")}</a>${own ? act(t("이 장소 선택", "Select venue"), "choose", "secondary", false).replace('data-helper="choose"', `data-helper="choose" data-index="${index}"`) : ""}</div></article>`).join("")}${own ? `<article class="helper-venue helper-other-venue"><div><h4>${t("다른 장소 찾기", "Find another venue")}</h4><p>${t("추천에 없는 장소도 지도에서 찾거나 직접 입력할 수 있습니다.", "Search the map or enter a venue that is not listed.")}</p></div><div class="helper-venue-actions">${act(t("다른 장소 직접 찾기", "Find another venue directly"), "other-place", "secondary")}</div></article>` : ""}</div>${spaces.has_attribution ? '<div id="helper-search-attribution"></div>' : ""}${own ? `<div class="helper-after-venues">${act(t("지역만 정하고 완료", "Finish with area only"), "confirm-area", "ghost")}</div>` : ""}</section>` : ""}
        <p id="helper-status" role="status" aria-live="polite"></p>${error}`,
      );
      const areaTrack = target.querySelector(".helper-areas");
      if (areaTrack?.clientWidth) {
        const card = customSelected
          ? areaTrack.querySelector(".helper-area-custom")
          : [...areaTrack.querySelectorAll(".helper-area[data-area-id]")].find((item) => item.dataset.areaId === selectedAreaId);
        if (card) areaTrack.scrollLeft = card.getBoundingClientRect().left - areaTrack.getBoundingClientRect().left + areaTrack.scrollLeft - (areaTrack.clientWidth - card.clientWidth) / 2;
      }
      const regionDetails = target.querySelector(".helper-region-details");
      if (regionDetails) regionDetails.addEventListener("toggle", () => { regionDetailsOpen = regionDetails.open; });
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
      const customForm = target.querySelector("#helper-custom-area");
      if (customForm)
        bindForm(customForm, async (values) => {
          await work(t("지역의 이동 시간을 확인하는 중입니다…", "Checking travel to this area…"), async () => {
            if (!data.result) {
              await api(endpoint + "/regions", "POST", version());
              await reload();
            }
            const added = await api(endpoint + "/regions/custom", "POST", { ...version(), ...values });
            selectedAreaId = added.area_id;
            customSelected = false;
            await reload();
            [...target.querySelectorAll(".helper-area[data-area-id]")].find((card) => card.dataset.areaId === selectedAreaId)?.scrollIntoView({ block: "nearest", inline: "center" });
          });
        });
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
              regionDetailsOpen = false;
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
        if (action === "custom-area") {
          customSelected = true;
          regionDetailsOpen = true;
          draw();
          target.querySelector("#helper-custom-area [name=query]")?.focus();
          return;
        }
        if (action === "area") {
          selectedAreaId = button.dataset.areaId;
          if (customSelected) {
            customSelected = false;
            draw();
            [...target.querySelectorAll(".helper-area[data-area-id]")].find((card) => card.dataset.areaId === selectedAreaId)?.focus();
          } else {
            target.querySelectorAll(".helper-area").forEach((card) => card.setAttribute("aria-pressed", String(card.dataset.areaId === selectedAreaId)));
            const areaInput = target.querySelector("#helper-space-search [name=area_id]");
            if (areaInput) areaInput.value = selectedAreaId;
            button.scrollIntoView({ block: "nearest", inline: "center" });
          }
          return;
        }
        if (action === "other-place") {
          const dialog = document.querySelector("#place-helper-dialog");
          if (dialog) { dialog.dataset.focusPlace = "true"; dialog.close(); }
          return;
        }
        if (action === "confirm-area") {
          const area = data.result?.areas.find((item) => item.id === selectedAreaId);
          if (area) await work(t("지역을 확정하는 중입니다…", "Confirming the area…"), () => onAreaConfirmed(area));
          return;
        }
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
        if (button.isConnected && action !== "area" && action !== "custom-area" && action !== "confirm-area") {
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
