// Dev-only page (?lab=voice, routed by the lead behind import.meta.env.DEV): the owner reads a few
// sentences aloud once and sees what each speech engine heard, side by side: Whisper on the local
// speech server and Gemini Nano, both through the app's own hearTurn. Nothing is recorded without
// the "录音" click, and no clip is stored: it lives in memory until the page closes.

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { SpeechEngine } from '@/contracts';
import { useServices } from '@/app/context';
import { hear, MAX_CLIP_MS, startRecording } from './voiceLabEngines';
import type { Recording } from './voiceLabEngines';
import { isMixedItem, LAB_ITEMS, score, summarise } from './voiceLabText';
import type { DiffOp, EngineOutcome, LabItem } from './voiceLabText';

const ENGINES: readonly { id: SpeechEngine; label: string }[] = [
  { id: 'whisper', label: 'Whisper large-v3-turbo（本机显卡服务 tools/speech-server）' },
  { id: 'nano', label: 'Gemini Nano（Chrome）' },
];

const EXPORT_URL = 'http://127.0.0.1:8766/voicelab.json';

type Cell = { state: 'running' } | ({ state: 'done' } & EngineOutcome);

interface ItemResult {
  /** Changes on every new recording of the item, so late answers for an old clip are dropped. */
  run: number;
  durationMs: number;
  out: Partial<Record<SpeechEngine, Cell>>;
}

interface Active {
  itemId: string;
  phase: 'opening' | 'live' | 'stopping';
  startedAt: number;
}

const S: Record<string, CSSProperties> = {
  page: { padding: 16, overflow: 'auto', height: '100vh', boxSizing: 'border-box', fontSize: 14, lineHeight: 1.5, maxWidth: 1200 },
  box: { border: '1px solid #8884', borderRadius: 6, padding: 12, margin: '12px 0' },
  table: { borderCollapse: 'collapse', width: '100%', marginTop: 8 },
  th: { textAlign: 'left', borderBottom: '1px solid #8886', padding: '4px 8px', whiteSpace: 'nowrap' },
  td: { borderBottom: '1px solid #8883', padding: '4px 8px', verticalAlign: 'top' },
  num: { borderBottom: '1px solid #8883', padding: '4px 8px', verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  muted: { opacity: 0.65 },
  err: { color: '#c0392b' },
  sub: { background: '#f5d76e88', borderRadius: 3, padding: '0 2px' },
  del: { color: '#c0392b', textDecoration: 'line-through', opacity: 0.8 },
  btn: { padding: '4px 14px', fontSize: 14, cursor: 'pointer' },
};

function Diff({ ops }: { ops: DiffOp[] }): ReactNode {
  return (
    <span>
      {ops.map((op, i) => {
        const gap = i > 0 ? ' ' : '';
        if (op.kind === 'same') return <span key={i}>{gap}{op.word}</span>;
        if (op.kind === 'sub') return <span key={i}>{gap}<span style={S.sub} title={`应为：${op.ref}`}>{op.hyp}</span></span>;
        if (op.kind === 'ins') return <span key={i}>{gap}<span style={S.sub} title="多出来的词">{op.hyp}</span></span>;
        return <span key={i}>{gap}<span style={S.del} title="漏掉的词">{op.ref}</span></span>;
      })}
    </span>
  );
}

function outcomeOf(cell: Cell | undefined): EngineOutcome | undefined {
  return cell && cell.state === 'done' ? cell : undefined;
}

/** WER of one cell against the item's reference; undefined when there is nothing to score. */
function werOf(item: LabItem, cell: Cell | undefined): number | undefined {
  const o = outcomeOf(cell);
  if (!item.ref || !o || o.error !== undefined || o.text === undefined) return undefined;
  return score(item.ref, o.text).wer;
}

const pct = (wer: number | null | undefined): string => (typeof wer === 'number' ? `${Math.round(wer * 100)}%` : '—');

export function VoiceLab() {
  const services = useServices();
  const [results, setResults] = useState<Record<string, ItemResult>>({});
  const [active, setActive] = useState<Active | null>(null);
  const [problem, setProblem] = useState('');
  const [exported, setExported] = useState('');
  const [, setTick] = useState(0);
  const recRef = useRef<Recording | null>(null);
  const autoStop = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runSeq = useRef(0);
  const stopRef = useRef<() => void>(() => undefined);

  // Close the microphone when the page goes away.
  useEffect(() => () => {
    if (autoStop.current) clearTimeout(autoStop.current);
    recRef.current?.cancel();
    recRef.current = null;
  }, []);

  // Seconds counter while recording.
  useEffect(() => {
    if (!active || active.phase !== 'live') return undefined;
    const t = setInterval(() => { setTick((n) => n + 1); }, 500);
    return () => { clearInterval(t); };
  }, [active]);

  const setCell = (itemId: string, run: number, engine: SpeechEngine, cell: Cell): void => {
    setResults((prev) => {
      const r = prev[itemId];
      if (!r || r.run !== run) return prev;
      return { ...prev, [itemId]: { ...r, out: { ...r.out, [engine]: cell } } };
    });
  };

  const record = (item: LabItem): void => {
    if (recRef.current || active) return;
    setProblem('');
    let rec: Recording;
    try {
      // Synchronously in the click: getUserMedia and the AudioContext.
      rec = startRecording();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      return;
    }
    recRef.current = rec;
    setActive({ itemId: item.id, phase: 'opening', startedAt: performance.now() });
    rec.ready.then(
      () => {
        if (recRef.current !== rec) return;
        setActive((a) => (a && a.itemId === item.id ? { ...a, phase: 'live', startedAt: performance.now() } : a));
        autoStop.current = setTimeout(() => { stopRef.current(); }, MAX_CLIP_MS);
      },
      (err: unknown) => {
        if (recRef.current !== rec) return;
        recRef.current = null;
        setActive(null);
        setProblem(err instanceof Error ? err.message : String(err));
      },
    );
  };

  const stop = (): void => {
    const rec = recRef.current;
    const a = active;
    if (!rec || !a || a.phase === 'stopping') return;
    if (autoStop.current) { clearTimeout(autoStop.current); autoStop.current = null; }
    setActive({ ...a, phase: 'stopping' });
    void rec.stop().then(
      (clip) => {
        recRef.current = null;
        setActive(null);
        runSeq.current += 1;
        const run = runSeq.current;
        setResults((prev) => ({ ...prev, [a.itemId]: { run, durationMs: clip.durationMs, out: { whisper: { state: 'running' }, nano: { state: 'running' } } } }));
        const item = LAB_ITEMS.find((i) => i.id === a.itemId);
        for (const engine of ENGINES) {
          void hear(services.ai, engine.id, clip, item ? isMixedItem(item) : false)
            .then((o) => { setCell(a.itemId, run, engine.id, { state: 'done', ...o }); });
        }
      },
      (err: unknown) => {
        recRef.current = null;
        setActive(null);
        setProblem(err instanceof Error ? err.message : String(err));
      },
    );
  };
  stopRef.current = stop;

  const rows = LAB_ITEMS.map((item) => {
    const r = results[item.id];
    const out: Partial<Record<SpeechEngine, EngineOutcome>> = {};
    for (const e of ENGINES) {
      const o = outcomeOf(r?.out[e.id]);
      if (o) out[e.id] = { ...o, wer: werOf(item, r?.out[e.id]) ?? null };
    }
    return { item, hasRef: item.ref !== null, out };
  });
  const summary = summarise(ENGINES.map((e) => e.id), rows.filter((row) => results[row.item.id]));

  const exportResults = async (): Promise<void> => {
    const json = JSON.stringify({
      at: new Date().toISOString(),
      items: rows.filter((row) => results[row.item.id]).map((row) => ({
        id: row.item.id,
        say: row.item.say,
        ref: row.item.ref,
        durationMs: results[row.item.id]?.durationMs ?? null,
        engines: Object.fromEntries(ENGINES.map((e) => [e.label, row.out[e.id] ?? null])),
      })),
      summary: summary.map((s) => ({ ...s, engine: ENGINES.find((e) => e.id === s.engine)?.label ?? s.engine })),
    }, null, 1);
    let copied = false;
    try {
      await navigator.clipboard.writeText(json);
      copied = true;
    } catch { /* no clipboard permission */ }
    // Text only (never audio), to the lead's local store; a failure is ignored.
    void fetch(EXPORT_URL, { method: 'POST', body: json }).catch(() => undefined);
    setExported(copied ? `已复制到剪贴板（${json.length} 字符），也试着发给了本机 127.0.0.1:8766。` : '剪贴板不可用；已试着发给本机 127.0.0.1:8766。');
  };

  const seconds = active && active.phase === 'live' ? Math.floor((performance.now() - active.startedAt) / 1000) : 0;

  return (
    <div style={S.page}>
      <h2 style={{ marginTop: 0 }}>语音识别对比（开发用）：Whisper 和 Gemini Nano</h2>
      <p>
        每一条点「录音」，照着读一遍（自然地读，就像面试时说话一样），读完点「停止」。同一段录音会交给两个引擎，
        和应用里一样通过 hearTurn：和原句不一样的词用<span style={S.sub}>黄色</span>标出，
        漏掉的词用<span style={S.del}>删除线</span>标出；错词率 = 错的词数 ÷ 原句词数（中文按每个字算一个词）。
        中英混合的条目按应用里的中文求助来听。
      </p>
      <p style={S.muted}>
        录音只保存在这个页面的内存里，关掉页面就没了。一次最长 {MAX_CLIP_MS / 1000} 秒。Whisper 需要先启动 tools/speech-server/setup.sh。
      </p>
      {problem && <p style={S.err}>{problem}</p>}

      {LAB_ITEMS.map((item, index) => {
        const r = results[item.id];
        const mine = active?.itemId === item.id ? active : null;
        return (
          <div key={item.id} style={S.box}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div style={{ minWidth: 24, fontWeight: 600 }}>{index + 1}.</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 17, fontWeight: 500 }}>{item.say}</div>
                {!item.ref && <div style={S.muted}>自由发挥，没有原句，只看文字。</div>}
                {mine && (
                  <div style={{ marginTop: 6 }}>
                    <strong>{mine.phase === 'opening' ? '正在打开麦克风…' : mine.phase === 'stopping' ? '正在结束…' : `● 录音中 ${seconds} 秒，请说`}</strong>
                  </div>
                )}
              </div>
              {mine
                ? <button type="button" style={S.btn} disabled={mine.phase !== 'live'} onClick={stop}>停止</button>
                : <button type="button" style={S.btn} disabled={active !== null} onClick={() => { record(item); }}>{r ? '重录' : '录音'}</button>}
            </div>
            {r && (
              <table style={S.table}>
                <thead>
                  <tr>
                    <th style={S.th}>引擎</th>
                    <th style={S.th}>听到的（录音 {(r.durationMs / 1000).toFixed(1)} 秒）</th>
                    {item.ref && <th style={S.th}>错词率</th>}
                    <th style={S.th}>耗时</th>
                  </tr>
                </thead>
                <tbody>
                  {ENGINES.map((e) => {
                    const cell = r.out[e.id];
                    const o = outcomeOf(cell);
                    const sc = item.ref && o && o.error === undefined && o.text !== undefined ? score(item.ref, o.text) : null;
                    return (
                      <tr key={e.id}>
                        <td style={{ ...S.td, whiteSpace: 'nowrap' }}>{e.label}</td>
                        <td style={S.td}>
                          {!cell && <span style={S.muted}>—</span>}
                          {cell?.state === 'running' && <span style={S.muted}>识别中…</span>}
                          {o?.error !== undefined && <span style={S.err}>{o.error}</span>}
                          {o && o.error === undefined && (
                            <>
                              <div>{o.text ? o.text : <span style={S.muted}>（空）</span>}</div>
                              {sc && sc.errors > 0 && <div style={{ fontSize: 12, marginTop: 2 }}><Diff ops={sc.ops} /></div>}
                            </>
                          )}
                        </td>
                        {item.ref && <td style={S.num}>{sc ? pct(sc.wer) : '—'}</td>}
                        <td style={S.num}>{typeof o?.ms === 'number' ? `${o.ms} ms` : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        );
      })}

      <h3>汇总</h3>
      <table style={{ ...S.table, width: 'auto' }}>
        <thead>
          <tr>
            <th style={S.th}>引擎</th>
            <th style={S.th}>平均错词率</th>
            <th style={S.th}>算了几条</th>
            <th style={S.th}>平均耗时</th>
            <th style={S.th}>出错</th>
          </tr>
        </thead>
        <tbody>
          {summary.map((s) => (
            <tr key={s.engine}>
              <td style={S.td}>{ENGINES.find((e) => e.id === s.engine)?.label}</td>
              <td style={S.num}>{pct(s.avgWer)}</td>
              <td style={S.num}>{s.scored}</td>
              <td style={S.num}>{s.avgMs === null ? '—' : `${s.avgMs} ms`}</td>
              <td style={S.num}>{s.errors}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={S.muted}>
        平均错词率只算有原句的条目；耗时是从发出 hearTurn 到收到文字。这里的时限放宽到 30 秒（应用里是 2.5 秒），
        所以耗时超过 2500 ms 的结果在应用里会算没听到。Gemini Nano 第一次听会先建会话，所以第一条会慢一些。
      </p>
      <div style={{ margin: '12px 0 32px' }}>
        <button type="button" style={S.btn} onClick={() => { void exportResults(); }}>导出结果</button>{' '}
        <span style={S.muted}>{exported || '把结果（只有文字，没有录音）复制成 JSON。'}</span>
      </div>
    </div>
  );
}
