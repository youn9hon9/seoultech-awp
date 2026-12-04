const test = require("node:test");
const assert = require("node:assert/strict");
const providers = require("../lib/place-providers");
process.env.GOOGLE_MAPS_API_KEY = "maps-test-only";
process.env.GEMINI_API_KEY = "gemini-test-only";
process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
const original = global.fetch;
test.after(() => {
  global.fetch = original;
});
const json = (body) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
test("Google Places는 실제 대중교통 지점만 반환하고 Routes에 확정 도착 시간을 보낸다", async () => {
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url, options });
    return url.includes("places.googleapis")
      ? json({
          places: [
            {
              id: "station",
              displayName: { text: "역" },
              formattedAddress: "공개 지점",
              location: { latitude: 37, longitude: 127 },
              types: ["subway_station"],
              googleMapsUri: "https://maps.google.com/place",
            },
            {
              id: "home",
              displayName: { text: "주거" },
              location: { latitude: 37, longitude: 127 },
              types: ["premise"],
            },
          ],
        })
      : json({
          routes: [
            {
              duration: "1801s",
              legs: [
                {
                  steps: [
                    {
                      transitDetails: {
                        transitLine: {
                          nameShort: "7호선",
                          vehicle: { type: "SUBWAY" },
                        },
                      },
                    },
                    {
                      transitDetails: {
                        transitLine: {
                          name: "100번",
                          vehicle: { type: "BUS" },
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        });
  };
  const points = await providers.searchPoints("서울특별시 노원구 지하철역");
  assert.equal(points.length, 1);
  assert.equal(points[0].id, "station");
  const route = await providers.transit(
    points[0],
    { id: "other" },
    "2026-12-05T05:00:00Z",
  );
  assert.equal(route.minutes, 31);
  assert.equal(route.transfers, 1);
  assert.equal(route.lines.length, 2);
  const body = JSON.parse(requests[1].options.body);
  assert.equal(body.arrivalTime, "2026-12-05T05:00:00Z");
  assert.equal(body.travelMode, "TRANSIT");
  assert.equal(body.origin.placeId, "station");
  assert.equal(requests[1].options.headers["X-Goog-Api-Key"], "maps-test-only");
});
test("검색 출처가 있는 구간만 후보로 만들고 개인 출발지·프로필은 Gemini 요청에서 제외한다", async () => {
  const section =
    "주소: 테스트 주소 123\n추천 이유: 대화할 수 있다는 공식 안내가 있습니다.\n확인할 점: 좌석은 방문 전 확인하세요.";
  let sent;
  global.fetch = async (url, options) => {
    const place={id:"verified-cafe",displayName:{text:"실제 카페"},formattedAddress:"테스트 주소 123",location:{latitude:37.56,longitude:126.94},googleMapsUri:"https://maps.google.com/verified",utcOffsetMinutes:540,rating:4.2,userRatingCount:120};
    if (url.includes("places:searchText")) return json({places:[place]});
    if (url.includes("places.googleapis.com/v1/places/")) {
      assert.match(options.headers["X-Goog-FieldMask"],/currentOpeningHours/);
      assert.match(options.headers["X-Goog-FieldMask"],/reviews/);
      return json(place);
    }
    sent = JSON.parse(options.body);
    return json({
      candidates: [
        {
          content: {
            parts: [
              {
                text:
                  "## 실제 카페\n" +
                  section +
                  "\n## 근거 없는 장소\n주소: 모름\n추천 이유: 모름\n확인할 점: 모름",
              },
            ],
          },
          groundingMetadata: {
            webSearchQueries: ["지역 카페"],
            groundingChunks: [
              { web: { title: "공식 안내", uri: "https://example.com/venue" } },
              { web: { title: "악성 링크", uri: "javascript:alert(1)" } },
            ],
            groundingSupports: [
              {
                segment: { text: "대화할 수 있다는 공식 안내가 있습니다." },
                groundingChunkIndices: [0, 1],
              },
            ],
            searchEntryPoint: {
              renderedContent: '<a href="https://google.com/search">검색</a>',
            },
          },
        },
      ],
    });
  };
  const result = await providers.searchSpaces({
    area: {
      name: "후보 역",
      latitude:37.56,longitude:126.94,
      address: "테스트 주소 123",
      average_minutes: 20,
      max_minutes: 35,
      private_origin: "비밀 출발지",
    },
    date: "2026-12-05",
    start: 840,
    end: 960,
    count: 4,
    kind: "cafe",
    budget: 10000,
    needs: "대화",
    language: "ko",
    userName: "비밀 이름",
    origins: ["비밀 출발지"],
  });
  assert.equal(result.venues.length, 1);
  assert.equal(result.venues[0].sources.length, 2);
  assert.equal(result.venues[0].address, "테스트 주소 123");
  assert.match(result.venues[0].cautions, /보장하지/);
  assert.equal(result.venues[0].id,"verified-cafe");
  assert.equal(result.venues[0].evidence.rating,4.2);
  assert.equal(result.venues[0].evidence.opening.status,"unknown");
  assert.doesNotMatch(result.venues[0].reason,/대화할 수 있다는 공식 안내/);
  assert.equal(JSON.stringify(sent).includes("비밀"), false);
  assert.deepEqual(sent.tools, [{ googleSearch: {} }]);
  const conditions = JSON.parse(sent.contents[0].parts[0].text);
  assert.equal(conditions.start, "14:00");
  assert.equal(conditions.end, "16:00");
});
test("검색 미실행·출처 누락·외부 실패는 허위 추천 대신 오류로 처리한다", async () => {
  const args = {
    area: { name: "지역" },
    date: "2026-12-05",
    start: 600,
    end: 660,
    count: 3,
    kind: "cafe",
    budget: 0,
    needs: "",
    language: "en",
  };
  global.fetch = async () =>
    json({
      candidates: [
        { content: { parts: [{ text: "## 없는 장소\n추천 이유: 좋음" }] } },
      ],
    });
  await assert.rejects(providers.searchSpaces(args), (e) => e.status === 502);
  global.fetch = async () => new Response("rate limited", { status: 429 });
  await assert.rejects(
    providers.searchSpaces(args),
    (e) => e.status === 429 && !e.message.includes("key"),
  );
  global.fetch = async () => {
    throw new Error("secret-must-not-leak");
  };
  await assert.rejects(
    providers.searchSpaces(args),
    (e) => e.status === 502 && !e.message.includes("secret-must-not-leak"),
  );
  global.fetch = async () => json({ routes: [] });
  assert.equal(
    await providers.transit({ id: "a" }, { id: "b" }, "2026-12-05T05:00:00Z"),
    null,
  );
});

test("Places 연동: 일부 실패는 제외, 전부 실패·동명이점·영업 불일치는 추천으로 포장하지 않는다", async () => {
 const args={area:{latitude:37.56,longitude:126.94,name:'신촌역'},date:'2026-12-05',start:600,end:660,language:'ko'};
 const candidate={name:'검증카페',address:'서울 서대문구 검증로 123',sources:[{title:'근거',url:'https://example.com/source'}]};
 const place={id:'verified',displayName:{text:candidate.name},formattedAddress:candidate.address,location:{latitude:37.56,longitude:126.94},googleMapsUri:'https://maps.google.com/verified',utcOffsetMinutes:540,rating:3.2,userRatingCount:25};
 global.fetch=async url=>url.includes('searchText')?json({places:[place]}):json(place);
 const result=await providers.verifyVenues([candidate],args);
 assert.equal(result.venues[0].evidence.opening.status,'unknown');
 assert.match(result.venues[0].reason,/확인할 수 없습니다/);
 global.fetch=async url=>url.includes('searchText')?json({places:[place]}):json({...place,businessStatus:'CLOSED_PERMANENTLY'});
 await assert.rejects(providers.verifyVenues([candidate],args),e=>e.status===502);
 global.fetch=async ()=>json({places:[place,{...place,id:'another-branch'}]});
 await assert.rejects(providers.verifyVenues([candidate],args),e=>e.status===502);
 global.fetch=async ()=>new Response('unavailable',{status:503});
 await assert.rejects(providers.verifyVenues([candidate],args),e=>e.status===502);
 global.fetch=async (url,options)=>{
   if(url.includes('searchText')) return JSON.parse(options.body).textQuery.includes('실패카페')?new Response('',{status:429}):json({places:[place]});
   return json(place);
 };
 const partial=await providers.verifyVenues([{...candidate,name:'실패카페'},candidate],args);
 assert.equal(partial.venues.length,1);assert.equal(partial.unverified_count,1);
 global.fetch=async url=>url.includes('searchText')?json({places:[place]}):new Response('{broken',{status:200});
 await assert.rejects(providers.verifyVenues([candidate],args),e=>e.status===502);
});
