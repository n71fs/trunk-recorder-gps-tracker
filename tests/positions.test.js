import test from "node:test";
import assert from "node:assert/strict";
import { PositionStore, normalize, unitKey, positionTopics } from "../positions.js";
import { PositionMap, project, unproject } from "../map.js";

const fix = (p = {}) => ({ system: "metro", unit: 12, lat: 38.9, lon: -77, time: 1700000000000, ...p });
test("coordinates are strict numbers, including valid zero coordinates", () => {
  assert.ok(normalize(fix({ lat: 0, lon: 0 })));
  for (const bad of [{ lat: null }, { lon: "-77" }, { lat: NaN }, { lon: Infinity }, { lat: 91 }, { lon: -181 }, { unit: 0 }, { system: "" }, { time: NaN }, { time: 1e20 }]) {
    assert.equal(normalize(fix(bad)), null);
  }
});
test("recorded calls accept unrecognized future protocols and isolate unit IDs per system", () => {
  const s = new PositionStore();
  s.ingest({ type: "history", entries: ["metro", "county"].map((system) => ({ record: {
    short_name: system, system_type: "future-radio", talkgroup: 3,
    srcList: [{ src: 12, time: 1700000000, lat: 0, lon: 12 }, { src: 13, time: 1700000000 }],
  } })) });
  assert.equal(s.latest().length, 2);
  assert.equal(s.latest()[0].protocol, "future-radio");
  assert.equal(s.latest()[0].time, 1700000000000);
  assert.equal(s.latest()[0].lat, 0);
});
test("live logs use system short names, correct engine time, and strict GPS matching", () => {
  const s = new PositionStore();
  s.ingest({ type: "log", lines: [
    { kind: "position", text: "Unit 12 at 38.90000, -77.00000 (TG 3)", system: "metro", timeS: 90 },
    { kind: "location", text: "Location registration 12", system: "metro", timeS: 91 },
  ] }, { rec: { status: { nowS: 100 }, config: { systems: [{ shortName: "metro", type: "future-radio" }] } }, receivedAt: 1700000010000 });
  assert.equal(s.latest().length, 1);
  assert.equal(s.latest()[0].time, 1700000000000);
  assert.equal(s.latest()[0].estimatedTime, true);
  assert.equal(s.latest()[0].protocol, "future-radio");
});
test("late history never moves a radio backward; copies are deduplicated and trails bounded", () => {
  const s = new PositionStore({ maxUnits: 2, maxPoints: 2 });
  s.add(fix({ time: 3000 })); s.add(fix({ time: 1000 })); s.add(fix({ time: 2000 }));
  assert.equal(s.add(fix({ time: 3000 })), false);
  assert.equal(s.latest()[0].time, 3000);
  assert.deepEqual(s.trail(unitKey(fix())).map((p) => p.time), [2000, 3000]);
  s.add(fix({ unit: 13, time: 4000 })); s.add(fix({ unit: 14, time: 5000 }));
  assert.deepEqual(s.latest().map((p) => p.unit), [14, 13]);
});
test("additional message adapters work without changing the model, including when another adapter fails", () => {
  const s = new PositionStore({ adapters: [
    { read() { throw new Error("broken extension"); } },
    { read(m) { return m.type === "new-gps" ? [fix({ protocol: m.protocol })] : []; } },
  ] });
  s.ingest({ type: "new-gps", protocol: "new-decoder" });
  assert.equal(s.latest()[0].protocol, "new-decoder");
  assert.equal(s.adapterErrors, 1);
});
test("GeoJSON exports only selected units, preserves provenance, and uses longitude first", () => {
  const s = new PositionStore(); s.add(fix()); s.add(fix({ system: "county" }));
  const data = JSON.parse(JSON.stringify(s.geoJSON([unitKey(fix())])));
  assert.equal(data.features.length, 1);
  assert.deepEqual(data.features[0].geometry.coordinates, [-77, 38.9]);
  assert.equal(data.features[0].properties.system, "metro");
  assert.equal(data.features[0].properties.time, "2023-11-14T22:13:20.000Z");
});
test("map projection round trips and clamps polar coordinates to finite map positions", () => {
  for (const [lon, lat] of [[0, 0], [-77.03, 38.9], [179.99, -40], [-179.99, 80]]) {
    const [a, b] = unproject(...project(lon, lat));
    assert.ok(Math.abs(a - lon) < 1e-8); assert.ok(Math.abs(b - lat) < 1e-8);
  }
  assert.ok(project(0, 90).every(Number.isFinite));
});
test("map fits radios across the date line without zooming out to the whole globe", () => {
  const view = { width: 900, height: 410, draw() {} };
  PositionMap.prototype.fit.call(view, [fix({ lon: 179.99 }), fix({ lon: -179.99 })]);
  assert.ok(view.center[0] < .001 || view.center[0] > .999);
  assert.ok(view.zoom >= 12);
});

test("plugin server history preserves original provenance and marks restored fixes", () => {
  const s = new PositionStore();
  s.ingest({ type: "history", entries: [], positions: [{ system: "city", unit: 42, lat: 38.9, lon: -77, time: 1700000000000, protocol: "dmr", origin: "live", estimatedTime: true }] });
  assert.equal(s.latest()[0].cached, true);
  assert.equal(s.latest()[0].origin, "live");
  s.ingest({ type: "gpsFix", positions: [{ system: "city", unit: 42, lat: 38.91, lon: -77, time: 1700000001000, protocol: "dmr", origin: "live", estimatedTime: false }] });
  assert.equal(s.latest()[0].cached, false);
  assert.equal(s.latest()[0].estimatedTime, false);
});

test('upstream standalone packet GPS without a talkgroup is ingested alongside voice GPS', () => {
  const store = new PositionStore();
  const receivedAt = Date.now();
  store.ingest({type:'log',lines:[
    {kind:'position',system:'city',timeS:10,text:'Unit 42 at 38.90000, -77.10000 (TG 20)'},
    {kind:'position',system:'city',timeS:11,text:'Unit 42 at 38.91000, -77.11000'},
    {kind:'position',system:'city',timeS:12,text:'Unit 42 at 38.92000, -77.12000 (TG bad)'},
  ]},{rec:{config:{systems:[{shortName:'city',type:'dmr'}]},status:{nowS:11}},receivedAt});
  const fixes=store.trail(unitKey({system:'city',unit:42}));
  assert.equal(fixes.length,2);assert.equal(fixes[0].talkgroup,20);assert.equal(fixes[1].talkgroup,null);
  assert.equal(fixes[1].time,receivedAt);assert.equal(fixes[1].protocol,'dmr');
});

test('structured unit positions retain precision/time and ignore unrelated/future unit events and duplicate logs', () => {
 const store = new PositionStore();
 const rec = {version:'0.6.0', config:{systems:[{shortName:'city',type:'tetra'}]}};
 const event = {kind:'position',short_name:'city',unit:42,lat:38.123456789,lon:-77.987654321,time:1700000000.123,talkgroup:null,tag:'Engine 42'};
 store.ingest({type:'unitEvent',event},{rec});
 store.ingest({type:'unitEvent',event:{...event,kind:'future-kind'}},{rec});
 store.ingest({type:'log',lines:[{kind:'position',system:'city',time:1700000000.123,text:'Unit 42 at 38.12346, -77.98765'}]},{rec});
 const fixes = store.trail(unitKey({system:'city',unit:42}));
 assert.equal(fixes.length,1);assert.equal(fixes[0].lat,event.lat);assert.equal(fixes[0].lon,event.lon);
 assert.equal(fixes[0].time,event.time*1000);assert.equal(fixes[0].protocol,'tetra');assert.equal(fixes[0].talkgroup,null);assert.equal(fixes[0].name,'Engine 42');
 for(const version of ['0.6.0','v0.6.0','0.7.1','1.0.0'])assert.deepEqual(positionTopics(version),['unit']);
 for(const version of ['0.5.3','v0.3.9-gps.1','unknown'])assert.deepEqual(positionTopics(version),['log']);
});
