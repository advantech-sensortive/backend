//  backend/routes/powerData.cjs
const express = require("express");
const router = express.Router();
const db = require("../db/connection.cjs");
const requireAuth = require("../middleware/requireAuth.cjs");
const { INFLUX_BUCKET, queryFlux } = require("../db/influx.cjs");


function logSqlError(tag, err) {
  console.error(` ${tag}`, {
    message: err?.message, code: err?.code, sqlState: err?.sqlState,
    sqlMessage: err?.sqlMessage, sql: err?.sql,
  });
}

/* =========================================================
 *  주간: 최신 데이터 시각 기준 "최근 7일" (일별 합)
 *    - 반개구간 사용: [start, end)
 *    - start = DATE(max_ts) - 6일 00:00:00
 *    - end   = DATE(max_ts) + 1일 00:00:00  → 마지막 날을 "하루 전체"로 포함
 * ========================================================= */
// 최근 7일 일별 전력 (Influx에서 조회)
router.get("/weekly", requireAuth, async (req, res) => {
  try {
    const uid = req.user?.id;
    if (!uid) return res.status(401).json({ success: false, message: "로그인 필요" });

    // now() 기준으로 30일만 보고, 그 안에서 마지막 7일만 tail
    const flux = `
      from(bucket: "${INFLUX_BUCKET}")
        |> range(start: -30d)
        |> filter(fn: (r) =>
          r._measurement == "sensor_power_raw" and
          r.user_id == "${uid}" and
          r._field == "Power_Consumption_Realistic"
        )
        |> aggregateWindow(every: 1d, fn: sum, createEmpty: false)
        |> keep(columns: ["_time", "_value"])
        |> sort(columns: ["_time"])
        |> tail(n: 7)
    `;

    const rows = await queryFlux(flux);

    // 프론트에서 쓰기 좋게 가공 (MySQL 버전과 비슷한 형태)
    const safe = rows.map(r => ({
      date: r._time.slice(0, 10),                // 'YYYY-MM-DD'
      power: Number(r._value ?? 0).toFixed(2),   // 소수 2자리
    }));

    return res.json({ success: true, rows: safe });
  } catch (err) {
    console.error("[GET /power-data/weekly] Influx 오류:", err);
    return res.status(500).json({ success: false, message: "주간 소비량 조회 실패" });
  }
});


/* =========================================================
 *  월간/범위: from~to가 없으면 max_ts의 "그 달 1일~말일"
 *    - 반개구간 사용: [start, end)
 *    - start = COALESCE(from, DATE_FORMAT(max_ts, '%Y-%m-01'))
 *    - end   = DATE_ADD(COALESCE(to, LAST_DAY(max_ts)), INTERVAL 1 DAY)
 *    - 옵션 필터: machineId, lineId
 * ========================================================= */
// /api/power-data/monthly?from=YYYY-MM-DD&to=YYYY-MM-DD&machineId=&lineId=
// 기간(기본: 이번 달) 일별 전력 (Influx에서 조회)
router.get("/monthly", requireAuth, async (req, res) => {
  try {
    const uid = req.user?.id;
    if (!uid) return res.status(401).json({ success: false, message: "로그인 필요" });

    let { from, to } = req.query;           // 'YYYY-MM-DD' 형식 기대
    const { machineId, lineId } = req.query;

    // from/to 없으면: "현재 기준 이번 달 1일 ~ 다음 달 1일"로 기본값 설정
    if (!from || !to) {
      const now = new Date();
      const y = now.getFullYear();
      const m = now.getMonth(); // 0~11

      const first = new Date(y, m, 1);          // 이번 달 1일 00:00
      const next  = new Date(y, m + 1, 1);      // 다음 달 1일 00:00

      const pad = n => String(n).padStart(2, "0");
      from = `${first.getFullYear()}-${pad(first.getMonth() + 1)}-${pad(first.getDate())}`;
      to   = `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}`;
    }

    // Influx는 ISO 시간 문자열 필요
    const startIso = `${from}T00:00:00Z`;
    const stopIso  = `${to}T00:00:00Z`;

    // 선택 필터(machineId, lineId)가 있으면 tag 필터 추가
    const optMachine = machineId ? `and r.machine_id == "${machineId}"` : "";
    const optLine    = lineId    ? `and r.production_line_id == "${lineId}"` : "";

    const flux = `
      from(bucket: "${INFLUX_BUCKET}")
        |> range(start: time(v: "${startIso}"), stop: time(v: "${stopIso}"))
        |> filter(fn: (r) =>
          r._measurement == "sensor_power_raw" and
          r.user_id == "${uid}" and
          r._field == "Power_Consumption_Realistic"
          ${optMachine}
          ${optLine}
        )
        |> aggregateWindow(every: 1d, fn: sum, createEmpty: false)
        |> keep(columns: ["_time", "_value"])
        |> sort(columns: ["_time"])
    `;

    const rows = await queryFlux(flux);

    const safe = rows.map(r => ({
      date: r._time.slice(0, 10),
      power: Number(r._value ?? 0).toFixed(2),
    }));

    return res.json({ success: true, rows: safe, from, to });
  } catch (err) {
    console.error("[GET /power-data/monthly] Influx 오류:", err);
    return res.status(500).json({ success: false, message: "월간 소비량 조회 실패" });
  }
});
// 임시 테스트용 라우터
router.get("/test-weekly-noauth", async (req, res) => {
  try {
    const uid = "1"; // testInflux.cjs에서 user_id=1로 넣은 기준

    const flux = `
      from(bucket: "${INFLUX_BUCKET}")
        |> range(start: -30d)
        |> filter(fn: (r) =>
          r._measurement == "sensor_power_raw" and
          r.user_id == "${uid}" and
          r._field == "Power_Consumption_Realistic"
        )
        |> aggregateWindow(every: 1d, fn: sum, createEmpty: false)
        |> keep(columns: ["_time", "_value"])
        |> sort(columns: ["_time"])
        |> tail(n: 7)
    `;

    const rows = await queryFlux(flux);

    const safe = rows.map(r => ({
      date: r._time.slice(0, 10),              // YYYY-MM-DD
      power: Number(r._value ?? 0).toFixed(2), // 소수 2자리
    }));

    return res.json({ success: true, rows: safe });
  } catch (err) {
    console.error("[GET /power-data/test-weekly-noauth] 오류:", err);
    return res.status(500).json({ success: false, message: "테스트 실패" });
  }
});


module.exports = router;
