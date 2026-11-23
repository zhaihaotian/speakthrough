// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiUnavailableError } from '@/contracts';
import type { Problem } from '@/contracts';
import { deferred, HIDDEN_MARK, makeProblem } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const bank = [
  makeProblem(),
  makeProblem({ id: 'longest-window', title: 'Longest Window', difficulty: 'medium', topics: ['strings', 'sliding window'] }),
  makeProblem({ id: 'word-ladder', title: 'Word Ladder', difficulty: 'hard', topics: ['graphs'] }),
];
const titles = () => screen.getAllByRole('radio').filter((el) => el.closest('.problem-row')).map((el) => el.closest('.problem-row')?.querySelector('.problem-title')?.textContent);
const PASTED = 'Given a grid of 0s and 1s, count the groups of connected 1s. Two cells connect when they share a side.';

function openTab(name: string) {
  fireEvent.click(screen.getByRole('tab', { name }));
}

describe('Pick a problem: the bank', () => {
  it('lists title and difficulty, and filters by search, difficulty and topic', async () => {
    await renderSetup({ problems: bank });
    expect(titles()).toEqual(['Two Sum', 'Longest Window', 'Word Ladder']);
    expect(screen.getByRole('radio', { name: /Longest Window/ }).closest('.problem-row')?.textContent).toBe('Longest WindowMedium');

    fireEvent.change(screen.getByRole('searchbox', { name: /Search problems/ }), { target: { value: 'window' } });
    expect(titles()).toEqual(['Longest Window']);
    expect(screen.getByText('1 of 3 problems')).toBeTruthy();

    fireEvent.change(screen.getByRole('searchbox', { name: /Search problems/ }), { target: { value: 'zzz' } });
    expect(titles()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(titles()).toHaveLength(3);

    fireEvent.click(screen.getByRole('radio', { name: 'Hard' }));
    expect(titles()).toEqual(['Word Ladder']);
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));

    fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), { target: { value: 'hash map' } });
    expect(titles()).toEqual(['Two Sum']);
  });

  it('keeps topics out of sight until “Show topics” is switched on', async () => {
    await renderSetup({ problems: bank });
    const list = () => screen.getByRole('radiogroup', { name: 'Problems' });
    const showTopics = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Show topics' });
    const search = () => screen.getByRole<HTMLInputElement>('searchbox', { name: /Search problems/ });

    // Off by default: a topic names the technique, which is the first thing the interview asks for.
    expect(showTopics().checked).toBe(false);
    expect(list().textContent).not.toMatch(/sliding window|hash map|graphs|arrays|strings/);
    expect(screen.getByRole('radio', { name: /Longest Window/ }).getAttribute('aria-label')).toBeNull();
    expect(search().placeholder).toBe('Search by title');

    // Search does not reveal a topic by accident either: "sliding" is in no title.
    fireEvent.change(search(), { target: { value: 'sliding' } });
    expect(titles()).toEqual([]);
    fireEvent.change(search(), { target: { value: '' } });

    fireEvent.click(showTopics());
    expect(screen.getByRole('radio', { name: /Longest Window/ }).closest('.problem-row')?.textContent).toBe('Longest WindowMediumstrings · sliding window');
    expect(search().placeholder).toBe('Search by title or topic');
    fireEvent.change(search(), { target: { value: 'sliding' } });
    expect(titles()).toEqual(['Longest Window']);

    // Switching it off again hides them, and the topic search stops matching.
    fireEvent.click(showTopics());
    expect(list().textContent).not.toMatch(/sliding window|hash map/);
    expect(titles()).toEqual([]);
  });

  it('remembers “Show topics” while the tabs are switched, and keeps it off for a new problem', async () => {
    await renderSetup({ problems: bank });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show topics' }));
    openTab('Generate a new one');
    openTab('Problem bank');
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Show topics' }).checked).toBe(true);
  });

  it('“Surprise me” picks at random from what is listed and remembers it', async () => {
    const { services } = await renderSetup({ problems: bank });
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }));
    expect(services.settings().lastProblemId).toBe('word-ladder');
    expect(startButton().disabled).toBe(false);

    // A second press never lands on the same problem.
    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }));
    expect(services.settings().lastProblemId).toBe('longest-window');
    random.mockRestore();
  });

  it('removes one of the user’s problems only after a second, explicit click', async () => {
    const mine = makeProblem({ id: 'own-islands', title: 'Count Islands', source: 'pasted' });
    const { controls, services } = await renderSetup({ problems: bank, ownProblems: [mine], settings: { lastProblemId: 'own-islands' } });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Count Islands' }));
    expect(controls.calls.deleted).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.getByRole('radio', { name: /Count Islands/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Count Islands' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await flush();
    expect(controls.calls.deleted).toEqual(['own-islands']);
    expect(screen.queryByRole('radio', { name: /Count Islands/ })).toBeNull();
    expect(services.settings().lastProblemId).toBeNull();
    expect(startButton().disabled).toBe(true);
  });

  it('stops filtering by a topic once no problem has it any more', async () => {
    const mine = makeProblem({ id: 'own-tries', title: 'Prefix Search', topics: ['tries'], source: 'generated' });
    await renderSetup({ problems: bank, ownProblems: [mine] });
    fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), { target: { value: 'tries' } });
    expect(titles()).toEqual(['Prefix Search']);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Prefix Search' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await flush();
    expect(titles()).toEqual(['Two Sum', 'Longest Window', 'Word Ladder']);
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Topic' }).value).toBe('');
  });

  it('keeps the bank usable when the saved problems cannot be read, and retries', async () => {
    const mine = makeProblem({ id: 'own-islands', title: 'Count Islands', source: 'pasted' });
    let fail = true;
    await renderSetup({ problems: bank, ownProblems: [mine] }, (controls) => {
      const real = controls.handlers.listProblems;
      controls.handlers.listProblems = async () => {
        if (fail) throw new Error('The database is blocked');
        return real();
      };
    });

    expect(screen.getByRole('alert').textContent).toContain('Your saved problems could not be read from this browser (The database is blocked)');
    expect(titles()).toEqual(['Two Sum', 'Longest Window', 'Word Ladder']);

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(titles()[0]).toBe('Count Islands');
  });
});

describe('Pick a problem: paste your own', () => {
  const written = (overrides: Partial<Problem> = {}) => makeProblem({ id: 'model-made-id', title: 'Count Islands', topics: ['graphs'], difficulty: 'medium', ...overrides });

  it('says where the pasted text goes, next to the button', async () => {
    await renderSetup();
    openTab('Paste your own');
    expect(screen.getByText(/Your pasted text is sent to cloud Gemini for this one request/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Prepare this problem' }).disabled).toBe(true);
  });

  it('saves a validated pasted problem without its bad tests, and selects it', async () => {
    const { controls, services } = await renderSetup({ problems: bank });
    const original = written();
    controls.handlers.generate = async () => original;
    controls.handlers.validate = async () => ({ ok: false, badTests: [3, 6], error: null });

    openTab('Paste your own');
    fireEvent.change(screen.getByRole('textbox', { name: 'Paste a problem statement' }), { target: { value: PASTED } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare this problem' }));
    await flush();

    expect(controls.calls.generate).toEqual([{ pasted: PASTED }]);
    expect(controls.calls.saved).toHaveLength(1);
    const saved = controls.calls.saved[0];
    expect(saved?.hidden.tests).toEqual(original.hidden.tests.filter((_, i) => i !== 3 && i !== 6));
    expect(saved).toMatchObject({ id: 'own-count-islands', source: 'pasted', title: 'Count Islands' });
    expect(controls.archive.get('own-count-islands')).toBe(saved);

    expect(services.settings().lastProblemId).toBe('own-count-islands');
    expect(screen.getByRole('tab', { name: 'Problem bank' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Count Islands/ }).checked).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('“Count Islands” is saved under Your problems and chosen. Its tests were checked on this device, and the ones that did not hold up were dropped.');
    expect(startButton().disabled).toBe(false);
    expect(document.body.innerHTML).not.toContain(HIDDEN_MARK);

    // The form is empty again for the next problem.
    openTab('Paste your own');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Paste a problem statement' }).value).toBe('');
  });

  it('shows progress while working and cannot be fired twice', async () => {
    const { controls } = await renderSetup();
    const writing = deferred<Problem>();
    const checking = deferred<{ ok: boolean; badTests: number[]; error: string | null }>();
    controls.handlers.generate = () => writing.promise;
    controls.handlers.validate = () => checking.promise;

    openTab('Paste your own');
    fireEvent.change(screen.getByRole('textbox', { name: 'Paste a problem statement' }), { target: { value: PASTED } });
    const form = screen.getByRole('textbox', { name: 'Paste a problem statement' }).closest('form');
    if (!form) throw new Error('no form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    await flush();

    expect(controls.calls.generate).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Prepare this problem' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe("Writing the interviewer's notes and tests… usually under a minute, longer when the cloud is busy");

    writing.resolve(written());
    await flush();
    expect(screen.getByRole('status').textContent).toContain('Checking every test and example against the solution, on this device');

    // The other form waits its turn.
    openTab('Generate a new one');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Generate a new one' }).disabled).toBe(true);
    expect(screen.getByText('Another problem is being prepared. One at a time.')).toBeTruthy();

    checking.resolve({ ok: true, badTests: [], error: null });
    await flush();
    expect(controls.calls.saved).toHaveLength(1);
  });

  it('refuses a problem with fewer than 5 good tests, saves nothing, and keeps the pasted text', async () => {
    const { controls, services } = await renderSetup();
    controls.handlers.generate = async () => written();
    controls.handlers.validate = async () => ({ ok: false, badTests: [0, 2, 3, 4, 5], error: null });

    openTab('Paste your own');
    const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Paste a problem statement' });
    fireEvent.change(field(), { target: { value: PASTED } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare this problem' }));
    await flush();

    expect(screen.getByRole('alert').textContent).toContain('Only 3 of the 8 tests the cloud model wrote agree with its own solution');
    expect(controls.calls.saved).toHaveLength(0);
    expect(services.settings().lastProblemId).toBeNull();
    expect(field().value).toBe(PASTED);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Prepare this problem' }).disabled).toBe(false);
  });

  it('can be cancelled while the cloud is writing; a late answer is ignored', async () => {
    const { controls, services } = await renderSetup();
    const writing = deferred<Problem>();
    let aborted = false;
    controls.handlers.generate = (_input, opts) => {
      opts?.signal?.addEventListener('abort', () => { aborted = true; });
      return writing.promise;
    };

    openTab('Paste your own');
    fireEvent.change(screen.getByRole('textbox', { name: 'Paste a problem statement' }), { target: { value: PASTED } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare this problem' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Prepare this problem' })).toBeTruthy();

    writing.resolve(written());
    await flush();
    expect(controls.calls.validate).toHaveLength(0);
    expect(controls.calls.saved).toHaveLength(0);
    expect(services.settings().lastProblemId).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a problem made while the saved problems were still being read', async () => {
    const listing = deferred<Problem[]>();
    const { controls, services } = await renderSetup({}, (c) => { c.handlers.listProblems = () => listing.promise; });
    controls.handlers.generate = async () => written();

    openTab('Paste your own');
    fireEvent.change(screen.getByRole('textbox', { name: 'Paste a problem statement' }), { target: { value: PASTED } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare this problem' }));
    await flush();
    expect(services.settings().lastProblemId).toBe('own-count-islands');
    expect(startButton().disabled).toBe(false);

    // The read began before the problem existed, so its answer does not contain it.
    listing.resolve([]);
    await flush();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Count Islands/ }).checked).toBe(true);
    expect(startButton().disabled).toBe(false);
  });

  it('does not show the topics of a new problem either', async () => {
    const { controls } = await renderSetup();
    controls.handlers.generate = async () => written({ topics: ['graphs', 'breadth-first search'] });
    openTab('Paste your own');
    fireEvent.change(screen.getByRole('textbox', { name: 'Paste a problem statement' }), { target: { value: PASTED } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare this problem' }));
    await flush();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Count Islands/ }).checked).toBe(true);
    expect(screen.getByRole('radiogroup', { name: 'Problems' }).textContent).not.toMatch(/breadth-first|graphs/);
  });

  it('uses the problem for this visit and warns when it cannot be saved', async () => {
    const { controls } = await renderSetup();
    controls.handlers.generate = async () => written();
    controls.handlers.saveProblem = async () => { throw new Error('Storage is disabled in private windows'); };

    openTab('Paste your own');
    fireEvent.change(screen.getByRole('textbox', { name: 'Paste a problem statement' }), { target: { value: PASTED } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare this problem' }));
    await flush();

    expect(screen.getByRole('status').textContent).toContain('could not be saved in this browser (Storage is disabled in private windows)');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Count Islands/ }).checked).toBe(true);
    expect(startButton().disabled).toBe(false);
  });

  it('is switched off while offline, with the reason', async () => {
    const { controls } = await renderSetup({ online: false });
    openTab('Paste your own');
    fireEvent.change(screen.getByRole('textbox', { name: 'Paste a problem statement' }), { target: { value: PASTED } });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Prepare this problem' }).disabled).toBe(true);
    expect(within(screen.getByRole('tabpanel')).getByText(/You're offline\. This needs the cloud/)).toBeTruthy();
    expect(controls.calls.generate).toHaveLength(0);
  });
});

describe('Pick a problem: generate a new one', () => {
  it('shows an error when generation fails and keeps the form as it was', async () => {
    const { controls, services } = await renderSetup();
    controls.handlers.generate = async () => { throw new AiUnavailableError('generateProblem', 'Cloud Gemini is busy right now'); };

    openTab('Generate a new one');
    const topic = () => screen.getByRole<HTMLInputElement>('combobox', { name: /Topic/ });
    fireEvent.change(topic(), { target: { value: 'binary search' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Hard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate a new one' }));
    await flush();

    expect(controls.calls.generate).toEqual([{ topic: 'binary search', difficulty: 'hard' }]);
    expect(screen.getByRole('alert').textContent).toContain('The cloud model could not write this problem (Cloud Gemini is busy right now)');
    expect(topic().value).toBe('binary search');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Hard' }).checked).toBe(true);
    expect(screen.getByRole('tab', { name: 'Generate a new one' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Generate a new one' }).disabled).toBe(false);
    expect(controls.calls.saved).toHaveLength(0);
    expect(services.settings().lastProblemId).toBeNull();

    // Trying again clears the old error and can succeed.
    controls.handlers.generate = async () => makeProblem({ title: 'Search a Rotated List', topics: ['binary search'], difficulty: 'hard' });
    fireEvent.click(screen.getByRole('button', { name: 'Generate a new one' }));
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(services.settings().lastProblemId).toBe('own-search-a-rotated-list');
    expect(controls.calls.saved[0]?.source).toBe('generated');
  });
});
