import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// A whole interview in the real app with the rule-only AI client (`?fake=1`): no model calls,
// no microphone, the voice muted. It walks walkthrough scenario B's key beats: the classic bug is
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

async function say(page: Page, text: string) {
  const box = page.getByPlaceholder('Type instead of speaking');
  await box.fill(text);
  await box.press('Enter');
  await expect(page.locator('.line', { hasText: text.slice(0, 40) }).first()).toBeVisible();
}

function interviewerLine(page: Page, pattern: RegExp) {
  return page.locator('.line.ivw', { hasText: pattern }).last();
}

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
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?fake=1');
  await page.getByLabel(/search problems/i).fill('longest');
  await page.getByText('Longest Substring Without Repeating Characters').first().click();
  await page.getByRole('button', { name: 'Start interview' }).last().click();

  // The room: start from the overlay (audio and microphone need a click).
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(interviewerLine(page, /Here's the problem/)).toBeVisible();

  await say(page, 'Can the string be empty? And is it case-sensitive?');
  await expect(interviewerLine(page, /empty/i)).toBeVisible();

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

  await setCode(page, FIXED);
  await say(page, "At the second b left jumps to 2, then at the last a it jumps back to 1. I'll only move left forward. I'm done.");

  // All tests pass; offline review (fake client) → the interviewer moves on to a follow-up.
  await expect(interviewerLine(page, /\?/).last()).toBeVisible();
  await expect(page.locator('.line.ivw').last()).not.toContainText(/"abba"/, { timeout: 30_000 });

  await page.getByRole('button', { name: /End interview|Stop here/ }).first().click();
  await expect(interviewerLine(page, /how do you think it went/i)).toBeVisible({ timeout: 20_000 });
  await say(page, 'I think it went well, but I missed the abba case at first.');
  await expect(interviewerLine(page, /questions for me/i)).toBeVisible({ timeout: 20_000 });
  await say(page, 'No, thank you.');

  // Consent dialog → keep everything on the device → the on-device report.
  await page.getByRole('button', { name: /Keep everything on this device/i }).click();
  await expect(page.getByRole('heading', { name: /Interview report/i })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/12 \/ 12|13 \/ 13/).first()).toBeVisible();
  await expect(page.getByText(/abba/).first()).toBeVisible();

  expect(errors, `page errors: ${errors.join(' | ')}`).toEqual([]);
});

test('Setup never shows a problem\'s hidden notes', async ({ page }) => {
  await page.goto('/?fake=1');
  await expect(page.getByText(/Longest Substring Without Repeating Characters/).first()).toBeVisible();
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/last_seen|referenceSolution|keyStep|O\(n\^2\)/);
});
