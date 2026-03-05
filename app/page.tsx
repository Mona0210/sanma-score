"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

type PlayerId = "p1" | "p2" | "p3";
type Player = { id: PlayerId; name: string };

type Rule = {
  returnPoint: number; // 返し点
  unit: number; // 1000点=1
  uma: number[]; // [1位,2位,3位]
  tobiBonusPerPerson: number; // 飛び人数 × これ（トップ加算）
  tobiPenalty: number; // 飛んだ人（通常 -10）
};

type Row = {
  hand: number;
  points: Record<PlayerId, number | "">; // 持ち点（入力）
  orderOverride: "" | string; // 同点処理（順位の並び "p1,p2,p3"）
  scoreOverride: Partial<Record<PlayerId, number | "">>; // 点数上書き（役満賞/チップ）
};

const STORAGE_KEY = "anyone-sanma-scoreboard-final-v1";
const TOTAL_POINTS = 105000; // 35000×3

function clampInt(v: string) {
  if (v.trim() === "") return "";
  const n = Number(v);
  if (!Number.isFinite(n)) return "";
  return Math.trunc(n);
}

function clampNumber(v: string) {
  if (v.trim() === "") return "";
  const n = Number(v);
  if (!Number.isFinite(n)) return "";
  return n;
}

function permutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  const res: T[][] = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const p of permutations(rest)) res.push([arr[i], ...p]);
  }
  return res;
}

function parseOrderOverride(s: string): PlayerId[] | null {
  const parts = s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length !== 3) return null;
  const ids = parts as PlayerId[];
  const set = new Set(ids);
  if (set.size !== 3) return null;
  return ids;
}

function buildTieOptions(selected: PlayerId[], effectivePoints: Record<PlayerId, number>) {
  const groups = new Map<number, PlayerId[]>();
  selected.forEach((id) => {
    const pt = effectivePoints[id];
    groups.set(pt, [...(groups.get(pt) ?? []), id]);
  });
  const hasTie = Array.from(groups.values()).some((g) => g.length >= 2);
  if (!hasTie) return null;

  const all = permutations(selected);
  const valid = all.filter((order) => {
    const [a, b, c] = order;
    const pa = effectivePoints[a],
      pb = effectivePoints[b],
      pc = effectivePoints[c];
    if (pa < pb) return false;
    if (pb < pc) return false;
    return true;
  });

  return valid.map((o) => o.join(","));
}

function calcAutoScores(selected: PlayerId[], rule: Rule, row: Row) {
  const raw: Record<PlayerId, number> = {} as any;
  for (const id of selected) {
    const v = row.points[id];
    if (typeof v !== "number")
      return { auto: null as null, tieOptions: null as string[] | null, hasAllPoints: false };
    raw[id] = v;
  }

  // 箱下なし：計算に使う点は 0 未満なら 0
  const effective: Record<PlayerId, number> = {} as any;
  for (const id of selected) effective[id] = Math.max(0, raw[id]);

  const tieOptions = buildTieOptions(selected, effective);

  let order: PlayerId[] | null = null;

  if (tieOptions) {
    const parsed = row.orderOverride ? parseOrderOverride(row.orderOverride) : null;
    if (parsed && tieOptions.includes(row.orderOverride)) order = parsed;
    else return { auto: null as null, tieOptions, hasAllPoints: true };
  } else {
    const arr = selected.map((id) => ({ id, pt: effective[id] }));
    arr.sort((a, b) => b.pt - a.pt);
    order = arr.map((x) => x.id);
  }

  // 飛び人数（入力がマイナスの人数）
  const nBusted = selected.filter((id) => raw[id] < 0).length;

  const auto: Record<PlayerId, number> = {} as any;
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    const base = (effective[id] - rule.returnPoint) / rule.unit;
    const uma = rule.uma[i] ?? 0;

    const tobiWinnerBonus = i === 0 ? rule.tobiBonusPerPerson * nBusted : 0;
    const tobiLoserPenalty = raw[id] < 0 ? rule.tobiPenalty : 0;

    auto[id] = base + uma + tobiWinnerBonus + tobiLoserPenalty;
  }
  
　// オカ（40000返し=オカ15をトップ取り）
  const OKA_TO_TOP = 15;
  auto[order[0]] += OKA_TO_TOP;

  return { auto, tieOptions, hasAllPoints: true };
  }

// 固定メンバー
const fixedPlayers: Player[] = [
  { id: "p1", name: "したら" },
  { id: "p2", name: "かまえ" },
  { id: "p3", name: "なかやま" },
];

const selected: PlayerId[] = ["p1", "p2", "p3"];

const rule: Rule = {
  returnPoint: 40000,
  unit: 1000,
  uma: [10, 0, -10],
  tobiBonusPerPerson: 10,
  tobiPenalty: -10,
};

function newRow(hand: number): Row {
  return {
    hand,
    points: { p1: "", p2: "", p3: "" },
    orderOverride: "",
    scoreOverride: {},
  };
}

export default function Page() {
  const [rows, setRows] = useState<Row[]>([newRow(1), newRow(2), newRow(3)]);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());

  function setRef(key: string) {
    return (el: HTMLInputElement | null) => {
      if (!el) return;
      inputRefs.current.set(key, el);
    };
  }

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed.rows) setRows(parsed.rows);
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ rows }));
    } catch {}
  }, [rows]);

  const perRow = useMemo(() => rows.map((r) => calcAutoScores(selected, rule, r)), [rows]);

  const totals = useMemo(() => {
    const sum: Record<PlayerId, number> = { p1: 0, p2: 0, p3: 0 };
    let count = 0;

    rows.forEach((r, idx) => {
      const { auto } = perRow[idx];
      if (!auto) return;

      for (const id of selected) {
        const ov = r.scoreOverride[id];
        const val = typeof ov === "number" ? ov : auto[id];
        if (typeof val !== "number") return;
      }

      count += 1;
      for (const id of selected) {
        const ov = r.scoreOverride[id];
        const val = typeof ov === "number" ? ov : auto[id];
        sum[id] += val ?? 0;
      }
    });

    return { sum, count };
  }, [rows, perRow]);

  function addRowAndMaybeFocus(focus: boolean) {
    setRows((prev) => [...prev, newRow(prev.length + 1)]);
    if (focus) {
      setTimeout(() => {
        const rowIdx = rows.length;
        inputRefs.current.get(`${rowIdx}-0`)?.focus();
      }, 0);
    }
  }

  function setPoint(rowIdx: number, pid: PlayerId, v: string) {
    setRows((prev) => {
      const next = [...prev];
      const r = next[rowIdx];
      next[rowIdx] = {
        ...r,
        points: { ...r.points, [pid]: clampInt(v) },
        orderOverride: "",
      };
      return next;
    });
  }

  function setOrderOverride(rowIdx: number, v: string) {
    setRows((prev) => {
      const next = [...prev];
      next[rowIdx] = { ...next[rowIdx], orderOverride: v };
      return next;
    });
  }

  function setScoreOverride(rowIdx: number, pid: PlayerId, v: string) {
    setRows((prev) => {
      const next = [...prev];
      const r = next[rowIdx];
      next[rowIdx] = {
        ...r,
        scoreOverride: { ...r.scoreOverride, [pid]: clampNumber(v) },
      };
      return next;
    });
  }

  function clearScoreOverride(rowIdx: number, pid: PlayerId) {
    setRows((prev) => {
      const next = [...prev];
      const r = next[rowIdx];
      const so = { ...r.scoreOverride };
      delete so[pid];
      next[rowIdx] = { ...r, scoreOverride: so };
      return next;
    });
  }

  function focusNext(rowIdx: number, colIdx: number) {
    if (colIdx < 2) {
      inputRefs.current.get(`${rowIdx}-${colIdx + 1}`)?.focus();
      return;
    }
    if (rowIdx < rows.length - 1) {
      inputRefs.current.get(`${rowIdx + 1}-0`)?.focus();
      return;
    }
    addRowAndMaybeFocus(true);
  }

  function resetAll() {
    if (!confirm("履歴を全消去します。よろしい？")) return;
    localStorage.removeItem(STORAGE_KEY);
    setRows([newRow(1), newRow(2), newRow(3)]);
  }

  return (
    <div className="wrap">
      <style>{`
        .wrap { padding: 12px; max-width: 980px; margin: 0 auto; font-family: system-ui; }
        .topbar { display:flex; justify-content:space-between; align-items:center; gap:12px; }
        .title { font-size: 18px; font-weight: 900; margin: 0; }
        .btn { padding: 10px 12px; border-radius: 12px; border: 1px solid #ccc; background: #fff; font-weight: 700; }
        .card { margin-top: 10px; border: 1px solid #ddd; border-radius: 14px; padding: 12px; }
        .muted { font-size: 12px; opacity: .75; }
        table { width: 100%; border-collapse: collapse; }
        th, td { padding: 8px; border-bottom: 1px solid #f2f2f2; vertical-align: top; }
        th { text-align:left; }
        .in { width: 140px; padding: 10px 10px; border: 1px solid #ccc; border-radius: 12px; font-size: 16px; }
        .scoreIn { width: 140px; padding: 10px 10px; border: 1px solid #ccc; border-radius: 12px; font-size: 16px; }
        .backBtn { padding: 10px 10px; border-radius: 12px; border: 1px solid #ccc; background: #fff; }
        .warn { display:inline-block; padding: 6px 10px; border-radius: 999px; border: 1px solid #f2c200; background: #fff9d6; font-size: 12px; font-weight: 800; }
        .ok { display:inline-block; padding: 6px 10px; border-radius: 999px; border: 1px solid #cfe8cf; background: #f3fff3; font-size: 12px; font-weight: 800; }
        .gridTotals { margin-top: 10px; display:flex; gap:12px; flex-wrap:wrap; }
        .totalBox { border: 1px solid #eee; border-radius: 14px; padding: 10px; min-width: 220px; }
        .name { font-weight: 900; }
        .rowTools { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
        .select { padding: 10px 10px; border: 1px solid #ccc; border-radius: 12px; font-size: 14px; }
        .tableWrap { overflow-x:auto; }
        @media (max-width: 720px) {
          .wrap { padding: 10px; }
          .title { font-size: 17px; }
          .in, .scoreIn { width: 120px; font-size: 16px; }
          th, td { padding: 6px; }
          .totalBox { min-width: 160px; }
        }
      `}</style>

      <div className="topbar">
        <h1 className="title">誰でもサンマ点数管理（仲間内）</h1>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" onClick={() => addRowAndMaybeFocus(false)}>
            行追加
          </button>
          <button className="btn" onClick={resetAll}>
            全消去
          </button>
        </div>
      </div>

      <div className="card">
        <div className="muted">
          固定メンバー：<b>したら / かまえ / なかやま</b>　
          ルール：返し40000・1000点=1・ウマ(+10,0,-10)・箱下なし・飛び(人数×トップ+10 & 飛んだ人-10)
        </div>
      </div>

      <div className="card">
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th style={{ minWidth: 60 }}>半荘</th>
                {fixedPlayers.map((p) => (
                  <th key={p.id} style={{ minWidth: 150 }}>
                    {p.name}（持ち点）
                  </th>
                ))}
                <th style={{ minWidth: 210 }}>同点処理</th>
                {fixedPlayers.map((p) => (
                  <th key={p.id + "_s"} style={{ minWidth: 170 }}>
                    {p.name}（点数：編集OK）
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {rows.map((r, rowIdx) => {
                const { auto, tieOptions, hasAllPoints } = perRow[rowIdx];

                let totalBadge: React.ReactNode = <span className="muted">—</span>;
                if (hasAllPoints) {
                  const sum =
                    (r.points.p1 as number) + (r.points.p2 as number) + (r.points.p3 as number);
                  totalBadge =
                    sum === TOTAL_POINTS ? (
                      <span className="ok">合計OK: {TOTAL_POINTS}</span>
                    ) : (
                      <span className="warn">合計ズレ: {sum}（正:{TOTAL_POINTS}）</span>
                    );
                }

                return (
                  <tr key={r.hand}>
                    <td>
                      <div style={{ fontWeight: 900 }}>#{r.hand}</div>
                      <div style={{ marginTop: 6 }}>{totalBadge}</div>
                    </td>

                    {fixedPlayers.map((p, colIdx) => (
                      <td key={p.id}>
                        <input
                          ref={setRef(`${rowIdx}-${colIdx}`)}
                          className="in"
                          type="number"
                          inputMode="numeric"
                          value={typeof r.points[p.id] === "number" ? r.points[p.id] : ""}
                          onChange={(e) => setPoint(rowIdx, p.id, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              focusNext(rowIdx, colIdx);
                            }
                          }}
                        />
                      </td>
                    ))}

                    <td>
                      {tieOptions ? (
                        <div className="rowTools">
                          <span className="warn">同点あり</span>
                          <select
                            className="select"
                            value={r.orderOverride}
                            onChange={(e) => setOrderOverride(rowIdx, e.target.value)}
                          >
                            <option value="">どっちが上？を選ぶ</option>
                            {tieOptions.map((opt) => {
                              const ids = parseOrderOverride(opt)!;
                              const label = ids
                                .map((id, i) => `${i + 1}位:${fixedPlayers.find((pp) => pp.id === id)?.name}`)
                                .join(" / ");
                              return (
                                <option key={opt} value={opt}>
                                  {label}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>

                    {fixedPlayers.map((p) => {
                      const ov = r.scoreOverride[p.id];
                      const autoVal = auto ? auto[p.id] : null;
                      const displayAuto =
                        typeof autoVal === "number" ? (Math.round(autoVal * 10) / 10).toFixed(1) : null;

                      const isOverridden = typeof ov === "number";
                      const shown = isOverridden
                        ? (Math.round((ov as number) * 10) / 10).toFixed(1)
                        : displayAuto ?? "";

                      return (
                        <td key={p.id + "_score"}>
                          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <input
                              className="scoreIn"
                              type="number"
                              inputMode="decimal"
                              value={shown}
                              placeholder={displayAuto ?? (tieOptions ? "同点処理待ち" : "-")}
                              onChange={(e) => setScoreOverride(rowIdx, p.id, e.target.value)}
                            />
                            <button
                              className="backBtn"
                              onClick={() => clearScoreOverride(rowIdx, p.id)}
                              disabled={!isOverridden}
                              style={{ opacity: isOverridden ? 1 : 0.35 }}
                              title="自動計算に戻す"
                            >
                              ↩
                            </button>
                          </div>
                          <div className="muted" style={{ marginTop: 4 }}>
                            自動: {displayAuto ?? (tieOptions ? "同点処理待ち" : "-")}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="gridTotals">
          {fixedPlayers.map((p) => {
            const sum = totals.sum[p.id];
            const avg = totals.count > 0 ? sum / totals.count : 0;
            return (
              <div key={p.id} className="totalBox">
                <div className="name">{p.name}</div>
                <div>合計: {Math.round(sum * 10) / 10}</div>
                <div>平均: {Math.round(avg * 10) / 10}</div>
                <div className="muted">対象半荘数: {totals.count}</div>
              </div>
            );
          })}
        </div>

        <div className="muted" style={{ marginTop: 10 }}>
          使い方：持ち点を入れて <b>Enter</b> を押すと次セルへ移動（最後まで行くと次の行へ）。役満賞/チップは「点数」欄を直接編集（↩で自動に戻る）。
        </div>
      </div>
    </div>
  );
}