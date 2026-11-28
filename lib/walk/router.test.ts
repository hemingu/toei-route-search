import { describe, expect, it } from "vitest";
import { buildGraph } from "./graph";
import { compactGraph, decodeCompact, encodeCompact } from "./compact";
import { WalkRouter } from "./router";

const LAT0 = 35.7, LON0 = 139.7;
const mLat = 111195;
const mLon = mLat * Math.cos((LAT0 * Math.PI) / 180);
/** 基準点から東へ x m、北へ y m の [lon, lat] */
const P = (x: number, y: number): [number, number] => [LON0 + x / mLon, LAT0 + y / mLat];
const road = (coords: [number, number][]) => ({
  geometry: { type: "LineString", coordinates: coords },
  properties: { highway: "residential" },
});
/** 10m ごとに点を打った直線の道 */
const dense = (a: [number, number], b: [number, number]) => {
  const out: [number, number][] = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    out.push(P(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
  }
  return out;
};

// コの字の道：(0,0)→(0,400)→(400,400)→(400,0)。(0,0) と (400,0) の間は道がない
const features = [road(dense([0, 0], [0, 400])), road(dense([0, 400], [400, 400])), road(dense([400, 400], [400, 0]))];

function makeRouter() {
  const g = buildGraph(features);
  const cg = compactGraph(g, [0], { keepWithin: 5000, source: "test" });
  return { cg, router: new WalkRouter(decodeCompact(encodeCompact(cg))) };
}

describe("徒歩の道路網", () => {
  it("分岐のない道を 1 本の辺にまとめ、まっすぐな部分の途中の点を間引く", () => {
    const { cg } = makeRouter();
    // 分岐がないのでコの字全体が 1 本の辺になる。残る途中の点は 2 つの角だけ
    expect(cg.edgeCount).toBe(1);
    expect(cg.gpt.length / 2).toBe(2);
    expect(cg.len[0]).toBeCloseTo(1200, -1);
  });

  it("バイナリに書き出して読み戻しても同じ", () => {
    const { cg } = makeRouter();
    const back = decodeCompact(encodeCompact(cg));
    expect(Array.from(back.lonE6)).toEqual(Array.from(cg.lonE6));
    expect(Array.from(back.gpt)).toEqual(Array.from(cg.gpt));
    expect(Array.from(back.ea)).toEqual(Array.from(cg.ea));
    expect(back.len[0]).toBeCloseTo(cg.len[0], 3);
  });

  it("直線ではなく道に沿って結ぶ", () => {
    const { router } = makeRouter();
    // (10,20) 付近から (390,20) 付近へ。直線なら 380m だが、道はコの字に回る
    const [fl, fa] = P(10, 20);
    const [tl, ta] = P(390, 20);
    const r = router.route(fa, fl, ta, tl)!;
    expect(r).not.toBeNull();
    expect(r.distance).toBeGreaterThan(1100);
    expect(r.distance).toBeLessThan(1200);
    // 両端は指定した地点、途中で北側の角を通る
    expect(r.geometry[0]).toEqual([fl, fa]);
    expect(r.geometry.at(-1)).toEqual([tl, ta]);
    const maxNorth = Math.max(...r.geometry.map((p) => p[1]));
    expect(maxNorth).toBeCloseTo(P(0, 400)[1], 6);
  });

  it("同じ道の上なら、その道に沿って進む", () => {
    const { router } = makeRouter();
    const [fl, fa] = P(5, 100);
    const [tl, ta] = P(5, 300);
    const r = router.route(fa, fl, ta, tl)!;
    expect(r.distance).toBeCloseTo(200, -1);
    expect(r.geometry.every((p) => p[1] <= P(0, 300)[1] + 1e-9)).toBe(true);
  });

  it("交差点をまたぐ経路と、上限を超える経路", () => {
    // 十字路を加えて交差点を作る：(200,400) から北へ 300m
    const g = buildGraph([...features, road(dense([200, 400], [200, 700]))]);
    const router = new WalkRouter(compactGraph(g, [0], { keepWithin: 5000, source: "test" }));
    const [fl, fa] = P(0, 10);
    const [tl, ta] = P(200, 690);
    const r = router.route(fa, fl, ta, tl)!;
    expect(r.distance).toBeGreaterThan(860);
    expect(r.distance).toBeLessThan(900);
    expect(router.route(fa, fl, ta, tl, 500)).toBeNull();
    // 道から遠すぎる地点は結べない
    const [xl, xa] = P(1500, 1500);
    expect(router.route(fa, fl, xa, xl)).toBeNull();
  });

  it("1 地点から複数地点までの道のり（道までの距離も含む）", () => {
    const { router } = makeRouter();
    // 西の道から 20m 東の点から：同じ道の上の点、コの字の反対側の点、道から遠すぎる点、上限を超える点
    const [fl, fa] = P(20, 100);
    const pts = [P(10, 300), P(390, 100), P(200, -100), P(390, 100)].map(([lon, lat]) => ({ lat, lon }));
    const d = router.distancesFrom(fa, fl, pts.slice(0, 3), 2000)!;
    expect(d[0]).toBeCloseTo(20 + 200 + 10, -1);
    expect(d[1]).toBeCloseTo(20 + 300 + 400 + 300 + 10, -1);
    expect(Number.isNaN(d[2])).toBe(true); // 最寄りの道まで 200m 超
    const near = router.distancesFrom(fa, fl, [pts[3]], 500)!;
    expect(near[0]).toBe(Infinity);
    // 出発点を道に結びつけられなければ null
    const [xl, xa] = P(200, -400);
    expect(router.distancesFrom(xa, xl, pts, 2000)).toBeNull();
  });
});
