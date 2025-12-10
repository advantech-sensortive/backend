// 📁 backend/routes/powercustom.cjs
// 선택 구간(일 단위) API: /meta, /day, /range  (GET/POST 호환)
// - 프론트 dayCustomApi.js의 호출 규약에 맞춤:
//   1) GET  /api/power-data/day?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=Asia/Seoul
//   2) GET  /api/power-custom/range?from=...&to=...&tz=...
//   3) POST /api/power-custom/range { from, to, tz }

const express = require("express");
const router = express.Router();
const db = require("../db/connection.cjs");
const requireAuth = require("../middleware/requireAuth.cjs");

/* ─────────────────────────────────────────────────────
 * 유틸
 * ───────────────────────────────────────────────────── */
function normYMD(s) {
  if (!s) return null;
  const p = String(s).slice(0, 10).replace(/[./]/g, "-");
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
const sortRange = (a, b) => (a <= b ? [a, b] : [b, a]);

function tzToOffset(tz) {
  if (!tz) return "+00:00";
  const z = String(tz).toLowerCase();
  if (z.includes("seoul") || z.includes("korea") || z.includes("sejong") || z === "+09:00") return "+09:00";
  if (/^[+-]\d{2}:\d{2}$/.test(z)) return z;
  return "+00:00";
}

function dateExpr(tzOffset) {
  // RDS에 UTC로 저장되어 있다는 가정. 로컬 저장이면 DATE(spr.`Timestamp`)로 교체
  if (tzOffset === "+00:00") return "DATE(spr.`Timestamp`)";
  return `DATE(CONVERT_TZ(spr.\`Timestamp\`, '+00:00', '${tzOffset}'))`;
}

function sqlDayAgg(dateCol) {
  return `
    SELECT ${dateCol} AS date,
           ROUND(SUM(spr.\`Power_Consumption_Realistic\`), 2) AS power
    FROM sensor_power_raw spr
    WHERE spr.user_id = ?
      AND ${dateCol} BETWEEN ? AND ?
    GROUP BY ${dateCol}
    ORDER BY ${dateCol} ASC
  `;
}

function rowsFromData(d) {
  if (Array.isArray(d?.rows)) return d.rows;
  if (Array.isArray(d?.data)) return d.data;
  if (Array.isArray(d)) return d;
  return [];
}

/* ─────────────────────────────────────────────────────
 * META: 데이터 전역 범위
 * GET /api/power-custom/meta?tz=Asia/Seoul
 * ───────────────────────────────────────────────────── */
router.get("/meta", requireAuth, (req, res) => {
  const uid = req.user.id;
  const tzOffset = tzToOffset(req.query.tz);
  const q = `
    SELECT DATE(MIN(\`Timestamp\`)) AS min_date,
           DATE(MAX(\`Timestamp\`)) AS max_date,
           COUNT(DISTINCT DATE(\`Timestamp\`)) AS days
    FROM sensor_power_raw
    WHERE user_id = ?
  `;
  db.query(q, [uid], (err, r) => {
    if (err) {
      console.error(" /power-custom/meta DB 오류:", err);
      return res.status(500).json({ ok: false, message: "메타 조회 실패" });
    }
    const row = r?.[0] || {};
    res.json({
      ok: true,
      tzOffset,
      minDate: row.min_date || null,
      maxDate: row.max_date || null,
      count: Number(row.days || 0),
    });
  });
});

/* ─────────────────────────────────────────────────────
 * DAY: 구간 집계(from/to | start/end) 또는 단일 date
 * GET /api/power-data/day?...  (또는 /api/power-custom/day?... )
 * ───────────────────────────────────────────────────── */
router.get("/day", requireAuth, (req, res) => {
  const uid = req.user.id;
  const tzOffset = tzToOffset(req.query.tz);

  const date = normYMD(req.query.date);
  const from = normYMD(req.query.from || req.query.start);
  const to   = normYMD(req.query.to   || req.query.end);

  const dcol = dateExpr(tzOffset);

  // 1) 단일 일자
  if (date) {
    const sql = `
      SELECT ${dcol} AS date,
             ROUND(SUM(spr.\`Power_Consumption_Realistic\`), 2) AS power
      FROM sensor_power_raw spr
      WHERE spr.user_id = ?
        AND ${dcol} = ?
      GROUP BY ${dcol}
      LIMIT 1
    `;
    return db.query(sql, [uid, date], (err, rows) => {
      if (err) {
        console.error(" /day(단일) DB 오류:", err);
        return res.status(500).json({ ok: false, message: "집계 실패" });
      }
      if (!rows?.length) return res.status(204).end();
      return res.json(rows);
    });
  }

  // 2) 구간(from/to)
  if (!from || !to) {
    return res.status(400).json({ ok: false, message: "from/to (또는 start/end) 필요" });
  }
  const [s, e] = sortRange(from, to);
  const sql = sqlDayAgg(dcol);

  db.query(sql, [uid, s, e], (err, rows) => {
    if (err) {
      console.error(" /day(구간) DB 오류:", err);
      return res.status(500).json({ ok: false, message: "집계 실패" });
    }
    res.json(rows || []);
  });
});

/* ─────────────────────────────────────────────────────
 * RANGE: 구간 집계 (GET/POST 양쪽 모두 허용)
 * GET  /api/power-custom/range?from&to&tz
 * POST /api/power-custom/range { from, to, tz }
 * ───────────────────────────────────────────────────── */
function handleRange(req, res) {
  const uid = req.user.id;
  const q = req.method === "GET" ? req.query : req.body || {};
  const from = normYMD(q.from || q.start);
  const to   = normYMD(q.to   || q.end);
  const tzOffset = tzToOffset(q.tz);
  if (!from || !to) {
    return res.status(400).json({ ok: false, message: "from/to (또는 start/end) 필요" });
  }
  const [s, e] = sortRange(from, to);
  const dcol = dateExpr(tzOffset);
  const sql = sqlDayAgg(dcol);

  db.query(sql, [uid, s, e], (err, rows) => {
    if (err) {
      console.error(` /range ${req.method} DB 오류:`, err);
      return res.status(500).json({ ok: false, message: "집계 실패" });
    }
    res.json(rows || []);
  });
}

router.get("/range", requireAuth, handleRange);
router.post("/range", requireAuth, handleRange);

module.exports = router;
