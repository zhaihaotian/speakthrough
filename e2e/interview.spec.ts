import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// A whole interview in the real app with the rule-only AI client (`?fake=1`): no model calls,
// no microphone, the voice muted. v0.3: the room runs the turn path (typed turns close at once,
// layer 1 answers every turn that needs an answer, the brain is skipped without a banner). It walks walkthrough scenario B's key beats: the classic bug is
// caught by the hidden tests and the interviewer asks about "abba" instead of saying "wrong",
// the fix passes, a follow-up comes, the wrap-up, the consent dialog, the on-device report.

const BUGGY = `def length_of_longest_substring(s: str) -> int:
    last_seen = {}
    best = 0
    left = 0
    for right, ch in enumerate(s):
        if ch in last_seen:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best
`;

const FIXED = BUGGY.replace('if ch in last_seen:', 'if ch in last_seen and last_seen[ch] >= left:');

async function setCode(page: Page, code: string) {
  const editor = page.locator('.cm-content').first();
  await editor.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  // insertText puts the text in as one input, so the editor does not auto-indent each line.
  await page.keyboard.insertText(code);
  await expect(editor).toContainText('return best');
}

async function say(page: Page, text: string, { last = false } = {}) {
  // A person takes a few seconds to answer; the interviewer judges replies by when they were said
  // (a line typed the instant a question appears cannot be a reply to it).
  await page.waitForTimeout(3_500);
  const box = page.getByPlaceholder('Type instead of speaking');
  await box.fill(text);
  await box.press('Enter');
  // The closing line ends the interview, and the room gives way to the report at once.
  if (!last) await expect(page.locator('.line', { hasText: text.slice(0, 40) }).first()).toBeVisible();
}

function interviewerLine(page: Page, pattern: RegExp) {
  return page.locator('.line.ivw', { hasText: pattern }).last();
}

// On failure, print the whole conversation: that is what explains an interviewer decision.
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const lines = await page.locator('.line').allInnerTexts().catch(() => [] as string[]);
  console.log(`conversation at failure:\n${lines.map((l) => `  ${l.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')}`);
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('speakthrough.settings.v1', JSON.stringify({ voiceMuted: true, voice: 'browser' }));
    } catch {
      // ignore
    }
  });
});

test('a full interview: abba is caught, fixed, followed up, and reported on the device', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  // Acceptance 25: the Start click installs the en-US speech pack with its own user activation
  // (nothing else that needs the gesture may run before it).
  const installFailures: string[] = [];
  page.on('console', (msg) => { if (/speech pack failed/i.test(msg.text())) installFailures.push(msg.text()); });

  await page.goto('/?fake=1');
  await page.getByLabel(/search problems/i).fill('longest');
  await page.getByText('Longest Substring Without Repeating Characters').first().click();
  // `?fake=1` needs no agreement (the rule-only client sends nothing), and since wave 11 there is no
  // mode to choose: Setup says how the interviewer runs, and Start is enabled at once.
  await expect(page.getByText('How the interviewer runs')).toBeVisible();
  await expect(page.getByRole('radio', { name: /Hybrid|Private/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Start interview' }).last().click();

  // The room: start from the overlay (audio and microphone need a click).
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(interviewerLine(page, /Here's the problem/)).toBeVisible();
  // No engine exists in the demo: it is skipped silently, so no engine-switch banner ever shows.
  const banner = /is slow right now|quota is used up|back on the cloud model|so the interviewer runs on this device|If no model answers in time/i;
  await expect(page.getByText(banner)).toHaveCount(0);

  await say(page, 'Can the string be empty? And is it case-sensitive?');
  await expect(interviewerLine(page, /empty/i)).toBeVisible();
  await expect(page.getByText(banner)).toHaveCount(0);

  await say(page, "I think a sliding window works. I keep the last index where each character appeared, and when I see a repeat, I move the left edge past it. That's O(n) time and O(k) space.");
  await expect(interviewerLine(page, /go ahead/i)).toBeVisible();

  // Run the visible examples: the classic bug passes both of them.
  await setCode(page, BUGGY);
  await page.getByRole('button', { name: /Run/ }).first().click();
  await expect(page.getByText(/abcbde/).first()).toBeVisible({ timeout: 60_000 });

  // I'm done: the hidden tests catch it and the interviewer asks about the input.
  await page.getByRole('button', { name: "I'm done" }).click();
  const abba = interviewerLine(page, /"abba"/);
  await expect(abba).toBeVisible({ timeout: 60_000 });
  await expect(abba).not.toContainText(/wrong/i);

  // v0.3 reply-always: an answer to the interviewer's own question gets words, never silence, and
  // never an agreement word while the value is not the expected one.
  const before = await page.locator('.line.ivw').count();
  await say(page, 'For abba it returns 3, because left jumps back to 1 at the last a.');
  await expect.poll(() => page.locator('.line.ivw').count(), { timeout: 15_000 }).toBeGreaterThan(before);
  const reply = page.locator('.line.ivw').last();
  await expect(reply).not.toContainText(/\b(wrong|correct|right|exactly)\b/i);

  // A person needs a few seconds to hear the question and change the code. Edits reported within
  // three seconds of "I'm done" count as part of the code that was submitted (src/session/policy/done.ts).
  await page.waitForTimeout(1_000);
  await setCode(page, FIXED);
  await say(page, "At the second b left jumps to 2, then at the last a it jumps back to 1. I'll only move left forward. I'm done.");

  // All tests pass; offline review (fake client) → the interviewer moves on to a follow-up.
  await expect(interviewerLine(page, /\?/).last()).toBeVisible();
  await expect(page.locator('.line.ivw').last()).not.toContainText(/"abba"/, { timeout: 30_000 });

  await page.getByRole('button', { name: /End interview|Stop here/ }).first().click();
  await expect(interviewerLine(page, /how do you think it went/i)).toBeVisible({ timeout: 20_000 });
  await say(page, 'I think it went well, but I missed the abba case at first.');
  await expect(interviewerLine(page, /questions for me/i)).toBeVisible({ timeout: 20_000 });
  await say(page, 'No, thank you.', { last: true });

  // Consent dialog → keep the report on the device → the on-device report.
  await page.getByRole('button', { name: /Keep my report on this device/i }).click();
  await expect(page.getByRole('heading', { name: /Interview report/i })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/12 \/ 12|13 \/ 13/).first()).toBeVisible();
  await expect(page.getByText(/abba/).first()).toBeVisible();

  expect(errors, `page errors: ${errors.join(' | ')}`).toEqual([]);
  expect(installFailures).toEqual([]);
});

test('Setup never shows a problem\'s hidden notes', async ({ page }) => {
  await page.goto('/?fake=1');
  await expect(page.getByText(/Longest Substring Without Repeating Characters/).first()).toBeVisible();
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/last_seen|referenceSolution|keyStep|O\(n\^2\)/);
});

// Wave 4, decision 5: Start never waits on Chrome's microphone question. Here the question is never
// answered (getUserMedia never settles): the interview must start in typed mode within about 8 s.
test('Start works when the microphone question is never answered: typed mode within about 8 s', async ({ page }) => {
  await page.addInitScript(() => {
    const never = () => new Promise<MediaStream>(() => {});
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: never, configurable: true });
    } else {
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: never }, configurable: true });
    }
  });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/?fake=1');
  await page.getByLabel(/search problems/i).fill('longest');
  await page.getByText('Longest Substring Without Repeating Characters').first().click();
  await page.getByRole('button', { name: 'Start interview' }).last().click();
  await page.getByRole('button', { name: 'Start interview' }).click();
  const started = Date.now();
  await expect(interviewerLine(page, /Here's the problem/)).toBeVisible({ timeout: 8_000 });
  expect(Date.now() - started).toBeLessThan(8_500);
  await expect(page.getByText(/so you can type your answers/i).first()).toBeVisible({ timeout: 8_000 });
  // Typing works while the microphone question is still open.
  await say(page, 'Can the string be empty?');
  await expect(interviewerLine(page, /empty/i)).toBeVisible();
  expect(errors, `page errors: ${errors.join(' | ')}`).toEqual([]);
});
