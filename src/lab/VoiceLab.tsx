// Dev-only page (?lab=voice, routed by the lead behind import.meta.env.DEV): the owner reads a few
// sentences aloud once and sees what each recogniser heard, side by side. Nothing is recorded
// without the "录音" click, nothing leaves the device unless the consent box is ticked, and no
// clip is stored: it lives in memory until the page closes.

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useServices } from '@/app/context';
import { hearCloud, hearGpu, hearNano, hearOnline, MAX_CLIP_MS, startRecording } from './voiceLabEngines';
import type { RecordedClip, Recording } from './voiceLabEngines';
import { LOCAL_ENGINES, resetRuns, runLocal } from './voiceLabLocal';
import type { LocalEngine, LocalEngineId } from './voiceLabLocal';
import { isMixedItem, LAB_ITEMS, latencyLabel, pcmToFloat, score, summarise } from './voiceLabText';
import type { DiffOp, EngineOutcome, LabItem } from './voiceLabText';

type EngineId = 'local' | 'nano' | 'gpu' | 'online' | 'flashLite' | 'flash' | LocalEngineId;

interface EngineRow { id: EngineId; label: string; cloud: boolean; model: boolean }

const BASE_ENGINES: readonly Omit<EngineRow, 'model'>[] = [
  { id: 'local', label: 'Chrome 本机识别', cloud: false },
  { id: 'nano', label: 'Gemini Nano（本机）', cloud: false },
  { id: 'gpu', label: 'Whisper large-v3-turbo（本机显卡服务，录音不出电脑）', cloud: false },
  { id: 'online', label: 'Chrome 在线识别（Google 服务器）', cloud: true },
  { id: 'flashLite', label: 'Gemini 云端听写（gemini-3.5-flash-lite）', cloud: true },
  { id: 'flash', label: 'Gemini 云端听写（gemini-3.8-flash）', cloud: true },
];

const ALL_ENGINES: readonly EngineRow[] = [
  ...BASE_ENGINES.map((e) => ({ ...e, model: false })),
  ...LOCAL_ENGINES.map((e) => ({ id: e.id, label: e.label, cloud: false, model: true })),
];

interface LocalState {
  phase: 'loading' | 'ready' | 'error';
  pct: number | null;
  text: string;
  /** Backend / precision used, or the WASM fallback warning. */
  note: string;
}

/** A recorded clip kept in memory (never stored) so a local model enabled later can hear it too. */
interface KeptClip {
  run: number;
  clip: RecordedClip;
  f32: Float32Array | null;
}

const CLOUD_MODELS: Partial<Record<EngineId, string>> = { flashLite: 'gemini-3.5-flash-lite', flash: 'gemini-3.8-flash' };

const EXPORT_URL = 'http://127.0.0.1:8766/voicelab.json';

type Cell = { state: 'running' } | { state: 'skipped' } | ({ state: 'done' } & EngineOutcome);

interface ItemResult {
  /** Changes on every new recording of the item, so late answers for an old clip are dropped. */
  run: number;
  durationMs: number;
  out: Partial<Record<EngineId, Cell>>;
}

interface Active {
  itemId: string;
  phase: 'opening' | 'live' | 'stopping';
  live: string;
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
  const [cloudOk, setCloudOk] = useState(false);
  const [results, setResults] = useState<Record<string, ItemResult>>({});
  const [active, setActive] = useState<Active | null>(null);
  const [replays, setReplays] = useState(0);
  const [problem, setProblem] = useState('');
  const [exported, setExported] = useState('');
  const [, setTick] = useState(0);
  const recRef = useRef<Recording | null>(null);
  const autoStop = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runSeq = useRef(0);
  const stopRef = useRef<() => void>(() => undefined);
  const [localState, setLocalState] = useState<Partial<Record<LocalEngineId, LocalState>>>({});
  /** Local engines ready to hear clips (a ref: read in callbacks that outlive a render). */
  const readyRef = useRef(new Set<LocalEngineId>());
  /** Each item's latest clip, in memory only, for local engines enabled later. */
  const clipsRef = useRef<Record<string, KeptClip>>({});

  // Close the microphone and free the local models when the page goes away.
  useEffect(() => () => {
    if (autoStop.current) clearTimeout(autoStop.current);
    recRef.current?.cancel();
    recRef.current = null;
    clipsRef.current = {};
    for (const id of readyRef.current) {
      const engine = LOCAL_ENGINES.find((e) => e.id === id);
      resetRuns(id);
      void engine?.dispose().catch(() => undefined);
    }
    readyRef.current.clear();
  }, []);

  // Seconds counter while recording.
  useEffect(() => {
    if (!active || active.phase !== 'live') return undefined;
    const t = setInterval(() => { setTick((n) => n + 1); }, 500);
    return () => { clearInterval(t); };
  }, [active]);

  const setCell = (itemId: string, run: number, engine: EngineId, cell: Cell): void => {
    setResults((prev) => {
      const r = prev[itemId];
      if (!r || r.run !== run) return prev;
      return { ...prev, [itemId]: { ...r, out: { ...r.out, [engine]: cell } } };
    });
  };

  const runEngines = (itemId: string, run: number, clip: RecordedClip, cloud: boolean): void => {
    const done = (engine: EngineId) => (o: EngineOutcome): void => { setCell(itemId, run, engine, { state: 'done', ...o }); };
    const fail = (engine: EngineId) => (err: unknown): void => {
      setCell(itemId, run, engine, { state: 'done', error: err instanceof Error ? err.message : String(err) });
    };
    void hearNano(services.ai, clip).then(done('nano'), fail('nano'));
    const item = LAB_ITEMS.find((i) => i.id === itemId);
    void hearGpu(clip, item ? isMixedItem(item) : false).then(done('gpu'), fail('gpu'));
    if (!cloud) return;
    setReplays((n) => n + 1);
    void hearOnline(clip).then(done('online'), fail('online')).finally(() => { setReplays((n) => n - 1); });
    for (const engine of ['flashLite', 'flash'] as const) {
      const model = CLOUD_MODELS[engine] ?? '';
      void hearCloud(() => services.backend.ai(), model, clip).then(done(engine), fail(engine));
    }
  };

  /** Queues one local model on one kept clip; the row shows "识别中…" until it answers. */
  const runLocalOn = (itemId: string, engine: LocalEngine): void => {
    const kept = clipsRef.current[itemId];
    const item = LAB_ITEMS.find((i) => i.id === itemId);
    if (!kept || !item) return;
    const { run } = kept;
    setCell(itemId, run, engine.id, { state: 'running' });
    kept.f32 ??= pcmToFloat(kept.clip.pcm);
    void runLocal(engine, kept.f32, { mixed: isMixedItem(item), durationMs: kept.clip.durationMs }).then(
      (r) => { setCell(itemId, run, engine.id, { state: 'done', text: r.text, ms: r.ms, first: r.first }); },
      (err: unknown) => { setCell(itemId, run, engine.id, { state: 'done', error: `本机模型出错：${err instanceof Error ? err.message : String(err)}` }); },
    );
  };

  /** "下载并启用": loads the model, then runs it on every clip already recorded. */
  const enableLocal = (engine: LocalEngine): void => {
    const now = localState[engine.id];
    if (now && now.phase !== 'error') return;
    const update = (patch: Partial<LocalState>): void => {
      setLocalState((prev) => ({ ...prev, [engine.id]: { phase: 'loading', pct: null, text: '', note: '', ...prev[engine.id], ...patch } }));
    };
    update({ phase: 'loading', pct: null, text: '准备中…', note: '' });
    resetRuns(engine.id);
    engine.load((p) => { update({ pct: p.pct, text: p.text }); }).then(
      (info) => {
        update({ phase: 'ready', pct: null, text: '', note: info.note });
        readyRef.current.add(engine.id);
        // "对已有录音重跑": every clip recorded so far.
        for (const itemId of Object.keys(clipsRef.current)) runLocalOn(itemId, engine);
      },
      (err: unknown) => {
        update({ phase: 'error', pct: null, text: `加载失败：${err instanceof Error ? err.message : String(err)}` });
        void engine.dispose().catch(() => undefined);
      },
    );
  };

  const record = (item: LabItem): void => {
    if (recRef.current || active) return;
    setProblem('');
    let rec: Recording;
    try {
      // Synchronously in the click: getUserMedia, the AudioContext and the speech-pack install.
      rec = startRecording((live) => { setActive((a) => (a && a.itemId === item.id ? { ...a, live } : a)); });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      return;
    }
    recRef.current = rec;
    setActive({ itemId: item.id, phase: 'opening', live: '', startedAt: performance.now() });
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
    const cloud = cloudOk;
    void rec.stop().then(
      (clip) => {
        recRef.current = null;
        setActive(null);
        runSeq.current += 1;
        const run = runSeq.current;
        const out: Partial<Record<EngineId, Cell>> = { local: { state: 'done', ...clip.local }, nano: { state: 'running' }, gpu: { state: 'running' } };
        for (const e of ALL_ENGINES) if (e.cloud) out[e.id] = cloud ? { state: 'running' } : { state: 'skipped' };
        setResults((prev) => ({ ...prev, [a.itemId]: { run, durationMs: clip.durationMs, out } }));
        clipsRef.current[a.itemId] = { run, clip, f32: null };
        runEngines(a.itemId, run, clip, cloud);
        for (const engine of LOCAL_ENGINES) if (readyRef.current.has(engine.id)) runLocalOn(a.itemId, engine);
      },
      (err: unknown) => {
        recRef.current = null;
        setActive(null);
        setProblem(err instanceof Error ? err.message : String(err));
      },
    );
  };
  stopRef.current = stop;

  // Local models appear once the owner has started loading them.
  const ENGINES = ALL_ENGINES.filter((e) => !e.model || localState[e.id as LocalEngineId] !== undefined);
  const rows = LAB_ITEMS.map((item) => {
    const r = results[item.id];
    const out: Partial<Record<EngineId, EngineOutcome>> = {};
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
      cloudCompared: cloudOk,
      localModels: Object.fromEntries(LOCAL_ENGINES.filter((e) => localState[e.id]).map((e) => [e.label, { repo: e.repo, ...localState[e.id] }])),
      items: rows.filter((row) => results[row.item.id]).map((row) => ({
        id: row.item.id,
        say: row.item.say,
        ref: row.item.ref,
        durationMs: results[row.item.id]?.durationMs ?? null,
        engines: Object.fromEntries(ENGINES.map((e) => {
          const cell = results[row.item.id]?.out[e.id];
          return [e.label, cell?.state === 'done' ? row.out[e.id] ?? null : cell?.state ?? null];
        })),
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

  const busy = active !== null || replays > 0;
  const seconds = active && active.phase === 'live' ? Math.floor((performance.now() - active.startedAt) / 1000) : 0;

  return (
    <div style={S.page}>
      <h2 style={{ marginTop: 0 }}>语音识别对比（开发用）</h2>
      <p>
        每一条点「录音」，照着读一遍（自然地读，就像面试时说话一样），读完点「停止」。同一段录音会交给几个识别器，
        下面的表格显示每个识别器听到了什么：和原句不一样的词用<span style={S.sub}>黄色</span>标出，
        漏掉的词用<span style={S.del}>删除线</span>标出；错词率 = 错的词数 ÷ 原句词数（中文按每个字算一个词）。
      </p>
      <p style={S.muted}>
        录音只保存在这个页面的内存里，不会写到磁盘或任何存储，只用于这次对比；关掉页面就没了。一次最长 {MAX_CLIP_MS / 1000} 秒。
      </p>
      <label style={{ ...S.box, display: 'block', cursor: 'pointer' }}>
        <input type="checkbox" checked={cloudOk} disabled={active !== null} onChange={(e) => { setCloudOk(e.target.checked); }} />{' '}
        同时把这些测试录音发给 Google 的在线服务做对比（Chrome 在线识别和云端 Gemini）。不勾选则只跑本机的两个。
      </label>
      {problem && <p style={S.err}>{problem}</p>}
      {replays > 0 && !active && <p style={S.muted}>Chrome 在线识别正在按原速回放录音（静音），{replays} 段排队中；结束前不能开始新的录音。</p>}

      <div style={S.box}>
        <h3 style={{ marginTop: 0 }}>本机开源模型（录音不出电脑）</h3>
        <p style={{ ...S.muted, marginTop: 0 }}>
          模型在这个浏览器里用显卡（WebGPU）运行，录音不会发出去，不需要勾选上面的框。点一次按钮下载并启用；以后录的每一条都会跑，
          已经录过的条目也会自动重跑一遍。几个本机模型排队一个一个跑，不抢显卡。第一次运行包括编译显卡程序，会比之后慢。
        </p>
        <table style={S.table}>
          <tbody>
            {LOCAL_ENGINES.map((engine) => {
              const st = localState[engine.id];
              return (
                <tr key={engine.id}>
                  <td style={S.td}>
                    <div>{engine.label}</div>
                    <div style={{ ...S.muted, fontSize: 12 }}>{engine.repo}</div>
                    {st?.note && <div style={{ fontSize: 12, ...(st.note.includes('WASM，会很慢') ? S.err : S.muted) }}>{st.note}</div>}
                  </td>
                  <td style={{ ...S.td, whiteSpace: 'nowrap' }}>
                    {!st || st.phase === 'error'
                      ? <button type="button" style={S.btn} onClick={() => { enableLocal(engine); }}>下载并启用（约 {engine.approxDownloadMB} MB，只下载一次，存在浏览器缓存里）</button>
                      : st.phase === 'loading'
                        ? <span>{st.pct === null ? st.text : `${st.pct}% · ${st.text}`}</span>
                        : <strong>已启用</strong>}
                    {st?.phase === 'error' && <div style={{ ...S.err, whiteSpace: 'normal' }}>{st.text}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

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
                    {mine.live && <div style={S.muted}>本机识别实时：{mine.live}</div>}
                  </div>
                )}
              </div>
              {mine
                ? <button type="button" style={S.btn} disabled={mine.phase !== 'live'} onClick={stop}>停止</button>
                : <button type="button" style={S.btn} disabled={busy} onClick={() => { record(item); }}>{r ? '重录' : '录音'}</button>}
            </div>
            {r && (
              <table style={S.table}>
                <thead>
                  <tr>
                    <th style={S.th}>识别器</th>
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
                          {cell?.state === 'skipped' && <span style={S.muted}>未勾选上面的框，没有发送。</span>}
                          {o?.error !== undefined && <span style={S.err}>{o.error}</span>}
                          {o && o.error === undefined && (
                            <>
                              <div>{o.text ? o.text : <span style={S.muted}>（空）</span>}</div>
                              {o.note && <div style={S.muted}>{o.note}</div>}
                              {sc && sc.errors > 0 && <div style={{ fontSize: 12, marginTop: 2 }}><Diff ops={sc.ops} /></div>}
                            </>
                          )}
                        </td>
                        {item.ref && <td style={S.num}>{sc ? pct(sc.wer) : '—'}</td>}
                        <td style={S.num}>{typeof o?.ms === 'number' ? `${o.ms} ms${o.first ? '（首次）' : ''}` : '—'}</td>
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
            <th style={S.th}>识别器</th>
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
              <td style={S.num}>{latencyLabel(s, ALL_ENGINES.find((e) => e.id === s.engine)?.model === true)}</td>
              <td style={S.num}>{s.errors}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={S.muted}>
        平均错词率只算有原句的条目；耗时：Chrome 两个识别器是从停止说话到给出最终结果，Gemini 是从发出请求到收到回答。
        Gemini Nano 在这里的时限放宽到 30 秒（应用里是 2.5 秒），所以耗时超过 2500 ms 的结果在应用里会被丢掉。
        本机开源模型的耗时是从把录音交给模型到拿回文字（不含排队），首次运行含编译时间，单独列出。
      </p>
      <div style={{ margin: '12px 0 32px' }}>
        <button type="button" style={S.btn} onClick={() => { void exportResults(); }}>导出结果</button>{' '}
        <span style={S.muted}>{exported || '把结果（只有文字，没有录音）复制成 JSON。'}</span>
      </div>
    </div>
  );
}
