// "Copy as Markdown": the report as plain text the user can paste into their notes.
// It mirrors what ReportView shows, including which sections a short on-device report leaves out.

import { DIMENSIONS, DIMENSION_LABELS } from '@/contracts';
import type { CoachedTurn, Report, TranscriptLine } from '@/contracts';
import { mmss } from '@/shared/format';
import {
  WHO_MATTERS, avgSuffix, checklistRows, clampScore, formatDate, hybridCounts, hybridSentences, plural,
  scoreByDimension, sourceLabel, styleLabel, taskRows, testsLine, voiceText, whoLabel,
  FLUENT_TITLE, SAY_IT_BETTER_TITLE, coachingEmptyText, coachingSourceText,
} from './format';

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const cell = (text: string): string => oneLine(text).replace(/\|/g, '\\|');

/** A fence longer than any run of backticks in the code, so the code cannot close it early. */
function fence(code: string): string {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longest + 1));
}

function quote(text: string): string {
  return text.split('\n').map((line) => `> ${line}`).join('\n');
}

function scoresSection(report: Report): string[] {
  const byDim = scoreByDimension(report.scores);
  const out = ['## Scores', '', '| Dimension | Score | Evidence | At |', '|---|---|---|---|'];
  for (const d of DIMENSIONS) {
    const s = byDim[d];
    if (!s) {
      out.push(`| ${DIMENSION_LABELS[d]} | not scored | | |`);
      continue;
    }
    const at = s.atSec === null ? '' : mmss(s.atSec);
    out.push(`| ${DIMENSION_LABELS[d]} | ${clampScore(s.score)} / 4 | ${cell(s.evidence)} | ${at} |`);
  }
  if (report.summary.trim()) out.push('', report.summary.trim());
  return out;
}

function solutionsSection(report: Report): string[] {
  const out = ['## Your solutions', ''];
  if (report.solutions.length === 0) {
    out.push('No version was saved: the interview ended before you said you were done.');
  }
  for (const v of report.solutions) {
    const label = v.label ? ` · ${oneLine(v.label)}` : '';
    const marks = fence(v.code);
    out.push(`### v${v.version}${label} (${mmss(v.atSec)})`, '', testsLine(v), '', `${marks}python`, v.code.replace(/\s+$/, ''), marks, '');
  }
  if (report.followUps.length > 0) {
    out.push('### Follow-ups asked', '', ...report.followUps.map((q) => `- ${oneLine(q)}`));
  }
  return out;
}

function checklistSection(report: Report): string[] {
  const out = ['## Checklist', ''];
  for (const row of checklistRows(report.checklist)) {
    if (!row.state) {
      out.push(`- [ ] ${row.label}: not covered`);
      continue;
    }
    const facts = [mmss(row.state.at)];
    if (WHO_MATTERS.has(row.item)) facts.unshift(whoLabel(row.state.by));
    const detail = row.state.detail.trim() ? ` · ${oneLine(row.state.detail)}` : '';
    out.push(`- [x] ${row.label}: ${facts.join(', ')}${detail}`);
  }
  out.push('', `Hints used: ${report.hintsUsed}`);
  return out;
}

function hybridSection(report: Report): string[] {
  const h = hybridCounts(report.hybrid);
  const out = ['## Where the AI ran', ''];
  out.push(`- On this device: ${plural(h.onDevice, 'call')}${avgSuffix(h.avgOnDeviceMs)}`);
  out.push(`- In the cloud: ${plural(h.cloud, 'call')}${avgSuffix(h.avgCloudMs)}`);
  if (h.rule > 0) out.push(`- Fixed rules, no model: ${plural(h.rule, 'decision')}`);
  if (h.voice > 0) out.push(`- Interviewer's voice, not counted as cloud inference: ${voiceText(h)}`);
  const rows = taskRows(report.hybrid);
  if (rows.length > 0) {
    out.push('- Per task:');
    for (const row of rows) out.push(`  - ${row.label}: ${row.onDevice} on-device, ${row.cloud} cloud, ${row.rule} rule`);
  }
  out.push('', hybridSentences(h).join(' '));
  if (report.cloudNote.trim()) out.push('', report.cloudNote.trim());
  return out;
}

const SAY_IT_BETTER = `## ${SAY_IT_BETTER_TITLE}`;

/** Wave 12 (U1): every coached turn, with its time, as the report shows it (all rows, none folded). */
function turnCoachingSection(turns: readonly CoachedTurn[], source: Report['coachingSource']): string[] {
  const out = [SAY_IT_BETTER, ''];
  const by = coachingSourceText(source ?? null);
  if (by) out.push(`${by}.`, '');
  if (turns.length === 0) {
    out.push(coachingEmptyText(source ?? null));
    return out;
  }
  for (const t of turns) {
    const why = t.why?.trim() ? ` (${oneLine(t.why)})` : '';
    out.push(`- \`${mmss(t.atSec)}\` You said: “${oneLine(t.said)}” · You meant: “${oneLine(t.meant)}” → Better: “${oneLine(t.better)}”${why}`);
  }
  return out;
}

function transcriptSection(lines: readonly TranscriptLine[]): string[] {
  const out = ['## Transcript', ''];
  for (const line of lines) {
    const t = `\`${mmss(line.t)}\``;
    const text = oneLine(line.text);
    if (line.who === 'system') {
      out.push(`- ${t} _${text}_`);
      continue;
    }
    const notes: string[] = [];
    if (line.tag) notes.push(line.tag);
    if (line.typed) notes.push('typed');
    if (line.hintLevel !== null) notes.push(`hint ${line.hintLevel}`);
    const who = line.who === 'you' ? 'You' : 'Interviewer';
    out.push(`- ${t} **${who}**${notes.length ? ` (${notes.join(', ')})` : ''}: ${text}`);
  }
  return out;
}

export function reportToMarkdown(report: Report, lines: readonly TranscriptLine[]): string {
  const blocks: string[][] = [];
  blocks.push([
    `# Interview report: ${oneLine(report.problemTitle)}`,
    '',
    [formatDate(report.startedAt), mmss(report.durationSec), styleLabel(report.style), sourceLabel(report.source)].join(' · '),
    '',
    'Pass mark is 2 on every dimension.',
  ]);
  blocks.push(scoresSection(report));
  blocks.push(solutionsSection(report));

  if (report.turnCoaching) {
    blocks.push(turnCoachingSection(report.turnCoaching, report.coachingSource));
  } else if (report.sayItBetter.length > 0) {
    blocks.push([
      SAY_IT_BETTER,
      '',
      ...report.sayItBetter.map((s) => `- You said: “${oneLine(s.said)}” → Better: “${oneLine(s.better)}”${s.why ? ` (${oneLine(s.why)})` : ''}`),
    ]);
  }
  if (report.nativeWalkthrough.trim()) {
    blocks.push([`## ${FLUENT_TITLE}`, '', report.nativeWalkthrough.trim()]);
  }
  if (report.howToSay.length > 0) {
    blocks.push([
      '## Phrases you asked for',
      '',
      ...report.howToSay.map((p) => {
        const alts = p.alts.length ? ` (or: ${p.alts.map(oneLine).join(' / ')})` : '';
        return `- ${oneLine(p.zh) || 'Asked in English'} → ${oneLine(p.en)}${alts}`;
      }),
    ]);
  }
  blocks.push(checklistSection(report));
  blocks.push(hybridSection(report));
  if (report.nextTime.trim()) blocks.push(['## Next time', '', report.nextTime.trim()]);
  if (report.selfAssessment?.trim()) blocks.push(['## Your self-assessment', '', quote(report.selfAssessment.trim())]);
  if (lines.length > 0) blocks.push(transcriptSection(lines));

  return `${blocks.map((block) => block.join('\n').trimEnd()).join('\n\n')}\n`;
}
