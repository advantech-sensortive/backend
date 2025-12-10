
const { InfluxDB, Point } = require("@influxdata/influxdb-client");

// .env에서 값 읽기
const url    = process.env.INFLUX_URL;
const token  = process.env.INFLUX_TOKEN;
const org    = process.env.INFLUX_ORG;
const bucket = process.env.INFLUX_BUCKET;

if (!url || !token || !org || !bucket) {
  console.warn("[Influx] INFLUX_* 환경 변수가 제대로 설정되지 않았습니다.");
}

// 클라이언트 / 기본 API
const influx   = new InfluxDB({ url, token });
const writeApi = influx.getWriteApi(org, bucket, "ns"); // ns = 나노초 단위
const queryApi = influx.getQueryApi(org);

/**
 * 센서 데이터 한 포인트 쓰기
 *  - measurement: 기본값 'sensor_power_raw'
 *  - userId: 사용자 id (tag)
 *  - powerKw: 실사용 전력 값 (field)
 *  - ts: JS Date (생략 시 new Date())
 *  - extraFields / extraTags: 추가 feature/태그
 */
async function writeSensorPoint({
  measurement = "sensor_power_raw",
  userId,
  powerKw,
  ts = new Date(),
  extraFields = {},
  extraTags = {},
}) {
  if (!userId) throw new Error("writeSensorPoint: userId가 필요합니다.");

  const p = new Point(measurement)
    .tag("user_id", String(userId))
    .floatField("Power_Consumption_Realistic", Number(powerKw));

  // 추가 태그
  Object.entries(extraTags).forEach(([k, v]) => {
    if (v !== undefined && v !== null) p.tag(k, String(v));
  });

  // 추가 필드
  Object.entries(extraFields).forEach(([k, v]) => {
    if (v === undefined || v === null) return;
    if (typeof v === "number")       p.floatField(k, v);
    else if (typeof v === "boolean") p.booleanField(k, v);
    else                              p.stringField(k, String(v));
  });

  p.timestamp(ts);

  writeApi.writePoint(p);
  await writeApi.flush(); // 버퍼 비우기
}

/**
 * Flux 문자열을 넘기면 전체 row를 배열로 돌려주는 헬퍼
 */
async function queryFlux(flux) {
  return await queryApi.collectRows(flux);
}

module.exports = {
  influx,
  writeApi,
  queryApi,
  INFLUX_BUCKET: bucket,
  writeSensorPoint,
  queryFlux,
};
