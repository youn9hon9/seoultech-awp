"use strict";
window.MoaMaps = (() => {
  let loading;
  const failures = new Set();
  function load() {
    if (window.google?.maps?.importLibrary) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const key = window.APP_CONFIG?.googleMapsBrowserKey;
      if (!key) {
        reject(new Error("missing_key"));
        return;
      }
      const script = document.createElement("script");
      const timer = setTimeout(() => reject(new Error("timeout")), 15000);
      window.moaMapsReady = () => {
        clearTimeout(timer);
        resolve();
      };
      window.gm_authFailure = () => {
        clearTimeout(timer);
        reject(new Error("authorization"));
        failures.forEach((fn) => fn());
      };
      script.src =
        "https://maps.googleapis.com/maps/api/js?" +
        new URLSearchParams({
          key,
          loading: "async",
          callback: "moaMapsReady",
          v: "weekly",
          language: document.documentElement.lang === "en" ? "en" : "ko",
          libraries: "maps,marker",
        });
      script.onerror = () => {
        clearTimeout(timer);
        reject(new Error("network"));
      };
      document.head.append(script);
    }).catch((err) => {
      loading = null;
      throw err;
    });
    return loading;
  }
  function pointFromUrl(url, name, address) {
    try {
      const u = new URL(url);
      if (!["www.google.com", "maps.google.com"].includes(u.hostname))
        return null;
      const query = u.searchParams.get("query") || "";
      if (!/^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(query)) return null;
      const [latitude, longitude] = query.split(",").map(Number);
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180
      )
        return null;
      return {
        id: u.searchParams.get("query_place_id") || "",
        name,
        address,
        latitude,
        longitude,
        url,
      };
    } catch {
      return null;
    }
  }
  function placeUrl(p) {
    const query = `${p.latitude},${p.longitude}`;
    const params = new URLSearchParams({ api: "1", query });
    if (p.id) params.set("query_place_id", p.id);
    return "https://www.google.com/maps/search/?" + params;
  }
  async function mount(
    target,
    { points = [], select, onPoi, t, readonly = false } = {},
  ) {
    const status = document.createElement("p");
    status.className = "map-status";
    status.setAttribute("role", "status");
    status.textContent = t("지도를 불러오는 중입니다…", "Loading map…");
    const canvas = document.createElement("div");
    canvas.className = "place-map-canvas";
    canvas.setAttribute("aria-label", t("장소 지도", "Place map"));
    target.replaceChildren(canvas, status);
    let map,
      markers = [],
      lastPoints = points,
      active = true;
    const observer = new MutationObserver(() => {
      if (!target.isConnected) controller.destroy();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const failed = () => {
      if (target.isConnected)
        status.textContent = t(
          "지도를 불러오지 못했습니다. 검색 결과에서 장소를 선택하거나 잠시 후 다시 시도하세요.",
          "Map unavailable. Select a search result or try again later.",
        );
    };
    const controller = {
      setPoints(values, selectedId) {
        lastPoints = values;
        if (!map) return;
        markers.forEach((m) => (m.map = null));
        markers = [];
        const bounds = new google.maps.LatLngBounds();
        for (const [i, p] of values.entries()) {
          if (!Number.isFinite(p.latitude) || !Number.isFinite(p.longitude))
            continue;
          const pin = document.createElement("span");
          pin.className =
            "venue-map-pin" + (p.id === selectedId ? " selected" : "");
          pin.textContent = String(i + 1);
          const marker = new google.maps.marker.AdvancedMarkerElement({
            map,
            position: { lat: p.latitude, lng: p.longitude },
            title: p.name,
            content: pin,
            gmpClickable: true,
          });
          marker.addListener("click", () => {
            if (active && target.isConnected) select?.(p);
          });
          markers.push(marker);
          bounds.extend(marker.position);
        }
        if (markers.length === 1) {
          map.setCenter(markers[0].position);
          map.setZoom(16);
        } else if (markers.length) map.fitBounds(bounds, 48);
      },
      destroy() {
        active = false;
        observer.disconnect();
        failures.delete(failed);
        markers.forEach((m) => {
          m.map = null;
          window.google?.maps?.event?.clearInstanceListeners(m);
        });
        markers = [];
        lastPoints = [];
        window.google?.maps?.event?.clearInstanceListeners(map);
        map = null;
      },
    };
    try {
      await load();
      if (!target.isConnected) return controller;
      await Promise.all([
        google.maps.importLibrary("maps"),
        google.maps.importLibrary("marker"),
      ]);
      if (!target.isConnected) return controller;
      map = new google.maps.Map(canvas, {
        center: { lat: 37.5598, lng: 126.9368 },
        zoom: 14,
        mapId: APP_CONFIG.googleMapId || "DEMO_MAP_ID",
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
        gestureHandling: "cooperative",
      });
      failures.add(failed);
      map.addListener("click", (ev) => {
        if (!readonly && onPoi && ev.placeId) {
          ev.stop();
          onPoi(ev.placeId);
        }
      });
      controller.setPoints(lastPoints);
      status.textContent = t(
        "핀을 누르면 장소를 확인할 수 있습니다.",
        "Select a pin to view the place.",
      );
    } catch {
      failed();
    }
    return controller;
  }
  return { mount, placeUrl, pointFromUrl };
})();
