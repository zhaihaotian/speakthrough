import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { NO_REPLY_NOTE } from '../src/session/lead/reply';
import type { E2EWindow } from './app/hook';
import { REPLIES, REPORT, TURNS, scriptedModel } from './model';
import type { ScriptedModel } from './model';

// A whole interview in the real app, led by the model interviewer (the lead policy) with a
// scripted interviewerAct model and Chrome's fake microphone (`?e2e=1`, see e2e/app/hook.ts).
// The candidate's turns go through the test API (actions.say), as spoken turns would after
// hearing. Every line the interviewer says is either a scripted moment (the opening, the wrap-up
// End asks for) or the model's words; when the model cannot answer, the room says so in a note.

const SOLUTION = `def length_of_longest_substring(s: str) -> int:
    last_seen = {}
    best = 0
    left = 0
    for right, ch in enumerate(s):
        if ch in last_seen and last_seen[ch] >= left:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best
`;

const OPENING = /Hi, thanks for joining\./;
const WRAP_UP = "Okay, let's stop here. How do you think it went?";

let model: ScriptedModel;

async function setCode(page: Page, code: string) {
  const editor = page.locator('.cm-content').first();
  await editor.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  // insertText puts the text in as one input, so the editor does not auto-indent each line.
  await page.keyboard.insertText(code);
  await expect(editor).toContainText('return best');
}

/** Waits until the interviewer is neither working out a reply nor speaking. */
async function quiet(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const view = (window as unknown as E2EWindow).__speakthroughSession?.getState();
    return view ? view.mic !== 'speaking' && view.mic !== 'thinking' && view.interviewer?.thinking !== true : false;
  })).toBe(true);
}

/** One candidate turn through the test API, once the interviewer is quiet. */
async function say(page: Page, text: string) {
  await quiet(page);
  await page.evaluate((t) => { (window as unknown as E2EWindow).__speakthroughSession?.actions.say(t); }, text);
  await expect(page.locator('.line', { hasText: text.slice(0, 40) }).first()).toBeVisible();
}

function interviewerLine(page: Page, text: string | RegExp) {
  return page.locator('.line.ivw', { hasText: text }).last();
}

function interviewerLines(page: Page): Promise<string[]> {
  return page.locator('.line.ivw').allInnerTexts();
}

// On failure, print the whole conversation and the model calls: that is what explains a decision.
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const lines = await page.locator('.line').allInnerTexts().catch(() => [] as string[]);
  console.log(`conversation at failure:\n${lines.map((l) => `  ${l.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')}`);
  console.log(`model calls: ${model.calls.map((c) => c.task).join(', ')}`);
});

test.beforeEach(async ({ page }) => {
  model = scriptedModel();
  await page.exposeFunction('__e2eModel', (task: Parameters<ScriptedModel['answer']>[0], input: unknown) => model.answer(task, input));
  await page.addInitScript(() => {
    try {
      localStorage.setItem('speakthrough.settings.v1', JSON.stringify({ speechEngine: 'nano' }));
    } catch {
      // A test without storage still chooses the engine in Setup.
    }
  });
});

test('a full interview led by the model: a failed reply, the plan, Run, I\'m done, a follow-up, the end, the report', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // Setup: every requirement is ready (the hook), so Start is enabled once Python has loaded.
  await page.goto('/?e2e=1');
  await page.getByLabel(/search problems/i).fill('longest');
  await page.getByText('Longest Substring Without Repeating Characters').first().click();
  const start = page.getByRole('button', { name: 'Start interview' }).last();
  await expect(start).toBeEnabled({ timeout: 90_000 });
  await start.click();

  // The opening is a scripted moment: the problem, read out.
  await expect(interviewerLine(page, OPENING)).toBeVisible();

  // The model cannot answer: the same request is sent twice, then a note, and nothing is spoken.
  const spokenBefore = (await interviewerLines(page)).length;
  await say(page, TURNS.unanswered);
  await expect(page.locator('.line.sys', { hasText: NO_REPLY_NOTE })).toBeVisible();
  const unanswered = model.told().filter((input) => input.turn === TURNS.unanswered);
  expect(unanswered).toHaveLength(2);
  expect(unanswered[1]).toEqual(unanswered[0]);
  expect(await interviewerLines(page)).toHaveLength(spokenBefore);

  // Said again, the model answers; then the plan.
  await say(page, TURNS.clarify);
  await expect(interviewerLine(page, REPLIES.clarify)).toBeVisible();
  await say(page, TURNS.approach);
  await expect(interviewerLine(page, REPLIES.approach)).toBeVisible();
  const told = model.told().at(-1);
  expect(told?.facts.join(' ')).toMatch(/Hidden tests: not run yet/);
  expect(told?.notes.followUps.map((f) => f.id)).toContain('f2');

  // Run the visible examples in the browser's Python.
  await setCode(page, SOLUTION);
  await page.getByRole('button', { name: /Run/ }).first().click();
  await expect(page.getByText(/abcbde/).first()).toBeVisible({ timeout: 60_000 });

  // I'm done: the model runs the hidden tests, is told the result, and asks a follow-up.
  await say(page, TURNS.done);
  await expect(interviewerLine(page, REPLIES.done)).toBeVisible();
  await expect(interviewerLine(page, REPLIES.followUp)).toBeVisible({ timeout: 60_000 });
  const judged = model.told().find((input) => input.turn === null && /hidden tests just finished/.test(input.note ?? ''));
  expect(judged?.facts.join(' ')).toMatch(/Hidden tests \(code version 1\): passed 13 of 13/);
  await say(page, TURNS.followUp);
  await expect(interviewerLine(page, REPLIES.afterFollowUp)).toBeVisible();

  // End: the scripted wrap-up asks for the self-assessment; the model ends the interview.
  await quiet(page);
  await page.getByRole('button', { name: 'End interview' }).click();
  await expect(interviewerLine(page, WRAP_UP)).toBeVisible();
  await say(page, TURNS.selfAssess);

  // The report, written by the (scripted) cloud model right after the interview.
  await expect(page.getByRole('heading', { name: /Interview report/i })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(REPORT.summary).first()).toBeVisible();
  expect(model.calls.filter((c) => c.task === 'finalReport')).toHaveLength(1);
  expect(model.calls.filter((c) => c.task === 'reviewCode')).toHaveLength(1);
  const report = model.calls.find((c) => c.task === 'finalReport')?.input as { transcript: { who: string; text: string }[] };
  expect(report.transcript.map((l) => l.text)).toEqual(expect.arrayContaining([TURNS.clarify, REPLIES.followUp, TURNS.selfAssess]));

  // Every interviewer line was a scripted moment or the model's words.
  const said = report.transcript.filter((l) => l.who === 'interviewer').map((l) => l.text);
  const allowed = [WRAP_UP, ...Object.values(REPLIES)];
  for (const line of said) expect(OPENING.test(line) || allowed.includes(line), line).toBe(true);
  expect(said.at(-1)).toBe(REPLIES.goodbye);

  expect(errors, `page errors: ${errors.join(' | ')}`).toEqual([]);
});

test('Setup never shows a problem\'s hidden notes', async ({ page }) => {
  await page.goto('/?e2e=1');
  await expect(page.getByText(/Longest Substring Without Repeating Characters/).first()).toBeVisible();
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/last_seen|referenceSolution|keyStep|O\(n\^2\)/);
});
