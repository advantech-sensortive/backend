// 📁 testInflux.cjs
require("dotenv").config();
const { InfluxDB, Point } = require("@influxdata/influxdb-client");

const url    = process.env.INFLUX_URL;
const token  = process.env.INFLUX_TOKEN;
const org    = process.env.INFLUX_ORG;
const bucket = process.env.INFLUX_BUCKET;

async function main() {
  const influx = new InfluxDB({ url, token });
  const writeApi = influx.getWriteApi(org, bucket, "ns");
  const queryApi = influx.getQueryApi(org);

  // 1) 테스트용 포인트 하나 쓰기
  const p = new Point("sensor_power_raw")
    .tag("user_id", "1")
    .floatField("Power_Consumption_Realistic", 123.45)
    .timestamp(new Date());

  writeApi.writePoint(p);
  await writeApi.close();
  console.log("✅ Influx write 성공");

  // 2) 최근 10분 데이터 읽기
  const flux = `
    from(bucket: "${bucket}")
      |> range(start: -10m)
      |> filter(fn: (r) => r._measurement == "sensor_power_raw")
      |> filter(fn: (r) => r._field == "Power_Consumption_Realistic")
  `;

  const rows = await queryApi.collectRows(flux);
  console.log("✅ Influx read 결과 개수:", rows.length);
  if (rows.length > 0) {
    console.log("최근 포인트:", rows[rows.length - 1]);
  }
}

main().catch(err => {
  console.error("❌ Influx 테스트 에러:", err);
});
