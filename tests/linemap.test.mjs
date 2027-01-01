// 전체 노선도에서 모든 역이 그림 안에, 서로 겹치지 않게 놓이는지 확인한다.
// 실행: node --test tests/linemap.test.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { WIDTH, layOut } from "../frontend/linemap.js";
import { LINES } from "../frontend/lines.js";

const PLACES = JSON.parse(readFileSync(new URL("../data/stations.json", import.meta.url), "utf-8"));

for (const line of Object.keys(LINES)) {
  test(`${line}호선 노선도`, () => {
    const { spots, height } = layOut(line, PLACES[line]);
    const names = Object.keys(spots);
    assert.deepEqual(new Set(names), new Set(Object.keys(PLACES[line])));
    for (const { x, y } of Object.values(spots)) assert.ok(x >= 0 && x <= WIDTH && y >= 0 && y <= height);
    let nearest = { distance: Infinity };
    names.forEach((a, i) => names.slice(i + 1).forEach((b) => {
      const distance = Math.hypot(spots[a].x - spots[b].x, spots[a].y - spots[b].y);
      if (distance < nearest.distance) nearest = { distance, a, b };
    }));
    assert.ok(nearest.distance > 3, `${nearest.a}, ${nearest.b}이 겹침`);
  });
}
