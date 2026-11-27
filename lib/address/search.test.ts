import { describe, expect, it } from "vitest";
import { buildAddressIndex, kanjiToNumber, normalizeTown, parseQuery, searchAddress } from "./search";
import type { AddressData } from "./types";

const data: AddressData = {
  generatedAt: "",
  sources: { gaiku: "x", oaza: "y" },
  towns: [
    { c: "千代田区", t: "永田町一丁目", lat: 35.67, lon: 139.74, j: 1, b: [["6", 35.6732, 139.7454], ["7", 35.674, 139.746]] },
    { c: "千代田区", t: "永田町二丁目", lat: 35.675, lon: 139.741, j: 1, b: [["6", 35.6751, 139.7411]] },
    { c: "千代田区", t: "六番町", lat: 35.688, lon: 139.731, j: 1, b: [["3", 35.6881, 139.7312]] },
    { c: "千代田区", t: "麹町六丁目", lat: 35.684, lon: 139.731, j: 0, b: [["1", 35.6846, 139.7313]] },
    { c: "江東区", t: "大島二十三丁目", lat: 35.69, lon: 139.83, j: 1, b: [] }, // 架空（漢数字の確認用）
  ],
};
const idx = buildAddressIndex(data);
const labels = (q: string) => searchAddress(idx, q).map((h) => h.label);

describe("正規化", () => {
  it("漢数字", () => {
    expect(kanjiToNumber("六")).toBe(6);
    expect(kanjiToNumber("十")).toBe(10);
    expect(kanjiToNumber("二十三")).toBe(23);
    expect(kanjiToNumber("十二")).toBe(12);
    expect(kanjiToNumber("あ")).toBeNull();
  });
  it("丁目の前だけ算用数字にする", () => {
    expect(normalizeTown("麹町六丁目")).toBe("麹町6丁目");
    expect(normalizeTown("六番町")).toBe("六番町");
    expect(normalizeTown("永田町１丁目")).toBe("永田町1丁目");
  });
  it("区切りの表記ゆれ", () => {
    expect(parseQuery("永田町1-6-3").candidates[0]).toEqual({ town: "永田町1丁目", block: "6" });
    expect(parseQuery("永田町一丁目6番3号").candidates[0]).toEqual({ town: "永田町1丁目", block: "6" });
    expect(parseQuery("東京都千代田区永田町１－６").candidates[0]).toEqual({ town: "千代田区永田町1丁目", block: "6" });
    expect(parseQuery("六番町3").candidates).toContainEqual({ town: "六番町", block: "3", exact: true });
  });
});

describe("検索", () => {
  it("街区まで特定", () => {
    expect(labels("永田町1-6")[0]).toBe("千代田区永田町一丁目6番");
    expect(labels("永田町一丁目6番3号")[0]).toBe("千代田区永田町一丁目6番");
    expect(labels("千代田区麹町6-1")[0]).toBe("千代田区麹町六丁目1番地");
    expect(labels("六番町3")[0]).toBe("千代田区六番町3番");
    // 「永田町」+「1番」の解釈は町名が完全一致しないので採らない
    expect(labels("永田町1-6")).toEqual(["千代田区永田町一丁目6番"]);
  });
  it("町丁目だけ・前方一致", () => {
    expect(labels("永田町")).toEqual(["千代田区永田町一丁目", "千代田区永田町二丁目"]);
    expect(labels("永田町2丁目")[0]).toBe("千代田区永田町二丁目");
    expect(labels("大島23丁目")[0]).toBe("江東区大島二十三丁目");
  });
  it("短すぎる・該当なし", () => {
    expect(labels("永")).toEqual([]);
    expect(labels("存在しない町")).toEqual([]);
  });
  it("街区が見つからなければ町丁目を返す", () => {
    const h = searchAddress(idx, "永田町1-99");
    expect(h[0]).toMatchObject({ label: "千代田区永田町一丁目", level: "town" });
  });
});
