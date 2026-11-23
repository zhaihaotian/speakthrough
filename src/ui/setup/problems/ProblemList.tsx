import { useEffect, useId, useRef, useState } from 'react';
import type { Difficulty } from '@/contracts';
import { BusyButton } from '@/ui/components/BusyButton';
import { ChoiceGroup } from '@/ui/components/ChoiceGroup';
import type { Choice } from '@/ui/components/ChoiceGroup';
import { Notice } from '@/ui/components/Notice';
import { DIFFICULTY_LABEL, isFiltering, matchesFilter, NO_FILTER, topicsOf } from './catalog';
import type { Catalog, ProblemFilter, ProblemRow } from './catalog';
import type { OwnProblems } from './useOwnProblems';

interface ProblemListProps {
  catalog: Pick<Catalog, 'own' | 'bank'>;
  selectedId: string | null;
  onSelect(id: string | null): void;
  own: Pick<OwnProblems, 'status' | 'error' | 'reload' | 'remove'>;
  filter: ProblemFilter;
  onFilterChange(filter: ProblemFilter): void;
  /**
   * Off by default: a problem's topics ("sliding window · hash map") name the technique, and
   * finding it is the first thing the interview asks of the candidate.
   */
  showTopics: boolean;
  onShowTopicsChange(show: boolean): void;
}

const DIFFICULTY_CHOICES: readonly Choice<Difficulty | 'all'>[] = [
  { value: 'all', label: 'All' },
  { value: 'easy', label: 'Easy' },
  { value: 'medium', label: 'Medium' },
  { value: 'hard', label: 'Hard' },
];

const SOURCE_LABEL: Record<ProblemRow['source'], string | null> = { bank: null, pasted: 'pasted', generated: 'generated' };

/** Scrolls only the list, never the page: opening Setup must not jump to the chosen problem. */
function revealInList(list: HTMLElement, id: string): void {
  const row = Array.from(list.querySelectorAll<HTMLElement>('[data-problem-id]')).find((el) => el.dataset.problemId === id);
  if (!row) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

export function ProblemList({
  catalog, selectedId, onSelect, own, filter, onFilterChange, showTopics, onShowTopicsChange,
}: ProblemListProps) {
  const radioName = useId();
  const searchId = useId();
  const topicId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const total = catalog.own.length + catalog.bank.length;
  const topics = topicsOf([...catalog.own, ...catalog.bank]);
  // A topic that left the menu (its last problem was removed) must not keep filtering unseen.
  const topicListed = topics.some((topic) => topic.toLowerCase() === filter.topic.toLowerCase());
  const applied: ProblemFilter = topicListed ? filter : { ...filter, topic: '' };
  const ownVisible = catalog.own.filter((row) => matchesFilter(row, applied, showTopics));
  const bankVisible = catalog.bank.filter((row) => matchesFilter(row, applied, showTopics));
  const visible = [...ownVisible, ...bankVisible];

  // Read after an await in remove(): the selection may have moved while the delete was running.
  const selectedNow = useRef(selectedId);
  selectedNow.current = selectedId;

  useEffect(() => {
    if (listRef.current && selectedId) revealInList(listRef.current, selectedId);
  }, [selectedId, visible.length]);

  const surprise = () => {
    const pool = visible.length > 1 ? visible.filter((row) => row.id !== selectedId) : visible;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (pick) onSelect(pick.id);
  };

  const remove = async (id: string) => {
    if (removingId) return;
    setRemovingId(id);
    const gone = await own.remove(id);
    setRemovingId(null);
    setConfirmingId(null);
    if (gone && id === selectedNow.current) onSelect(null);
  };

  const renderRow = (row: ProblemRow) => {
    const selected = row.id === selectedId;
    const sourceLabel = SOURCE_LABEL[row.source];
    const confirming = confirmingId === row.id;
    return (
      <div key={row.id} className={`problem-row${selected ? ' on' : ''}`} data-problem-id={row.id}>
        <label className="problem-pick">
          <input type="radio" name={radioName} checked={selected} onChange={() => onSelect(row.id)} />
          <span className="problem-title">{row.title}</span>
          <span className="problem-meta">
            <span className={`difficulty ${row.difficulty}`}>{DIFFICULTY_LABEL[row.difficulty] ?? row.difficulty}</span>
            {showTopics && row.topics.length > 0 && <span className="problem-topics">{row.topics.join(' · ')}</span>}
            {sourceLabel && <span className="badge plain">{sourceLabel}</span>}
          </span>
        </label>
        {row.source !== 'bank' && !confirming && (
          <button
            type="button"
            className="btn link problem-remove"
            aria-label={`Remove ${row.title}`}
            onClick={() => setConfirmingId(row.id)}
          >
            Remove
          </button>
        )}
        {confirming && (
          <span className="problem-confirm" role="group" aria-label={`Remove ${row.title}?`}>
            <span className="muted">Remove from this device?</span>
            <BusyButton
              className="small"
              busy={removingId === row.id}
              busyLabel="Removing…"
              onClick={() => { void remove(row.id); }}
            >
              Remove
            </BusyButton>
            <button type="button" className="btn small ghost" disabled={removingId === row.id} onClick={() => setConfirmingId(null)}>
              Keep
            </button>
          </span>
        )}
      </div>
    );
  };

  const countText = isFiltering(applied)
    ? `${visible.length} of ${total} problems`
    : `${total} problem${total === 1 ? '' : 's'}`;

  return (
    <div className="problem-browser">
      <div className="problem-filters">
        <label className="sr-only" htmlFor={searchId}>{showTopics ? 'Search problems by title or topic' : 'Search problems by title'}</label>
        <input
          id={searchId}
          type="search"
          className="field grow"
          placeholder={showTopics ? 'Search by title or topic' : 'Search by title'}
          value={filter.query}
          onChange={(event) => onFilterChange({ ...filter, query: event.currentTarget.value })}
        />
        <label className="sr-only" htmlFor={topicId}>Topic</label>
        <select
          id={topicId}
          value={applied.topic}
          onChange={(event) => onFilterChange({ ...filter, topic: event.currentTarget.value })}
        >
          <option value="">All topics</option>
          {topics.map((topic) => <option key={topic} value={topic}>{topic}</option>)}
        </select>
      </div>
      <div className="problem-filters">
        <ChoiceGroup
          legend="Difficulty"
          hideLegend
          layout="segmented"
          value={filter.difficulty}
          options={DIFFICULTY_CHOICES}
          onChange={(difficulty) => onFilterChange({ ...filter, difficulty })}
        />
        <span className="grow" />
        <button type="button" className="btn small" disabled={visible.length === 0} onClick={surprise}>Surprise me</button>
      </div>

      {own.error && (
        <Notice tone="error">
          {own.error}{' '}
          {own.status === 'error' && <button type="button" className="btn link" onClick={own.reload}>Try again</button>}
        </Notice>
      )}

      <div className="problem-list" ref={listRef} role="radiogroup" aria-label="Problems">
        {ownVisible.length > 0 && <div className="problem-group">Your problems</div>}
        {ownVisible.map(renderRow)}
        {ownVisible.length > 0 && bankVisible.length > 0 && <div className="problem-group">Problem bank</div>}
        {bankVisible.map(renderRow)}
        {visible.length === 0 && (
          <div className="problem-empty muted">
            {total === 0 ? 'There are no problems here yet. Paste or generate one.' : 'No problem matches these filters.'}{' '}
            {isFiltering(applied) && (
              <button type="button" className="btn link" onClick={() => onFilterChange(NO_FILTER)}>Clear filters</button>
            )}
          </div>
        )}
      </div>

      <div className="problem-foot">
        <span className="muted problem-count" aria-live="polite">{countText}</span>
        <span className="grow" />
        <label className="topic-switch" title="Topics name the technique. Leave this off to practice finding it yourself.">
          <input type="checkbox" checked={showTopics} onChange={(event) => onShowTopicsChange(event.currentTarget.checked)} />
          Show topics
        </label>
      </div>
    </div>
  );
}
