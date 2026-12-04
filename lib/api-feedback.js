// Successful writes have an explicit, localized server message. Read-only GETs
// retain their existing payloads and do not trigger success notifications.
module.exports = function apiFeedback(req, res, next) {
  const json = res.json.bind(res);
  const demo = Boolean(req.session?.demoId);
  res.json = (body) => {
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      res.statusCode >= 200 &&
      res.statusCode < 300 &&
      body &&
      typeof body === "object" &&
      !Array.isArray(body)
    ) {
      const route = (req.route?.path || "").replace(/^\/api/, "");
      const method = req.method;
      let message;
      if (route === "/register")
        message = [
          "회원가입이 완료되었습니다.",
          "Your account has been created.",
        ];
      else if (route === "/login" || route === "/login/google")
        message = ["로그인했습니다.", "Logged in."];
      else if (route.endsWith("/place-helper/points"))
        message = ["주소 검색 결과를 확인하세요.", "Review the matching addresses."];
      else if (route.endsWith("/place-helper/regions"))
        message = ["만남 지역 후보를 확인하세요.", "Review the suggested meeting areas."];
      else if (route.endsWith("/place-helper/spaces"))
        message = ["검색한 공간 후보를 확인하세요.", "Review the venues from web search."];
      else if (route.endsWith("/place-helper/origin"))
        message = method === "DELETE" ? ["내 출발지를 삭제했습니다.", "Your departure point was removed."] : ["이번 조율에 출발 주소를 임시로 적용했습니다.", "Your address is temporarily applied to this coordination."];
      else if (route.endsWith("/place-helper"))
        message = method === "DELETE" ? ["도우미를 종료하고 출발지·추천 결과를 삭제했습니다.", "Helper ended. Departure points and recommendations were deleted."] : ["AI 장소 추천 도우미를 시작했습니다.", "Place helper started."];
      else if (route === "/logout")
        message = demo
          ? ["체험을 종료했습니다.", "Demo ended."]
          : ["로그아웃했습니다.", "Logged out."];
      else if (route === "/demo/start")
        message = ["임시 체험을 시작했습니다.", "Temporary demo started."];
      else if (route === "/account/password")
        message = [
          "비밀번호를 변경했습니다. 다른 기기의 로그인이 종료되었습니다.",
          "Password changed. Other sessions have been signed out.",
        ];
      else if (route === "/account" && method === "DELETE")
        message = [
          "회원 탈퇴가 완료되었습니다.",
          "Your account has been deleted.",
        ];
      else if (route === "/invites")
        message = req.body?.regenerate
          ? ["초대 링크를 재발급했습니다.", "Invitation link reissued."]
          : res.statusCode === 201
            ? ["초대 링크를 발급했습니다.", "Invitation link created."]
            : ["초대 링크를 확인했습니다.", "Invitation link retrieved."];
      else if (route === "/invites/join")
        message = ["초대를 수락했습니다.", "Invitation accepted."];
      else if (route.endsWith("/draft"))
        message = [
          "시간표로 응답 초안을 만들었습니다. 확인 후 제출하세요.",
          "Availability draft prepared from your schedule. Review it before submitting.",
        ];
      else if (route.endsWith("/attendance"))
        message = ["참여 상태를 변경했습니다. 시간·장소는 유지됩니다.", "Attendance updated. Time and place remain unchanged."];
      else if (route.endsWith("/response"))
        message = ["시간 응답을 제출했습니다.", "Availability submitted."];
      else if (route.endsWith("/origin"))
        message = ["출발 지역을 저장했습니다.", "Departure area saved."];
      else if (route.endsWith("/confirm-time"))
        message = ["약속 시간을 확정했습니다.", "Meeting time confirmed."];
      else if (route.endsWith("/confirm-place"))
        message = req.body?.is_area === true
          ? ["만날 지역을 정하고 약속을 확정했습니다.", "Meeting confirmed with an area only."]
          : ["약속 장소를 확정했습니다.", "Meeting place confirmed."];
      else if (route.endsWith("/confirmation"))
        message = ["확정 정보를 변경했습니다.", "Confirmed details updated."];
      else if (route.endsWith("/reopen"))
        message = [
          "시간 응답 수집을 다시 시작했습니다.",
          "Availability collection restarted.",
        ];
      else if (route.endsWith("/transfer-host"))
        message = ["방장을 변경했습니다.", "Hosting transferred."];
      else if (route.endsWith("/restore"))
        message = [
          "재참여를 허용했습니다. 초대를 다시 수락하면 참여할 수 있습니다.",
          "Rejoining allowed. The person can accept an invitation again.",
        ];
      else if (route.endsWith("/members/:userId"))
        message = ["참여자를 내보냈습니다.", "Participant removed."];
      else if (route.endsWith("/leave"))
        message = ["탈퇴했습니다.", "You have left."];
      else if (route.endsWith("/join"))
        message = ["약속에 참여했습니다.", "You have joined the meeting."];
      else if (method === "DELETE") message = ["삭제했습니다.", "Deleted."];
      else if (res.statusCode === 201) message = ["등록했습니다.", "Created."];
      else message = ["변경 내용을 저장했습니다.", "Changes saved."];
      body = {
        ...body,
        message: message[req.get("Accept-Language")?.startsWith("en") ? 1 : 0],
      };
    }
    return json(body);
  };
  next();
};
