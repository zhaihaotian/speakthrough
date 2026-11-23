import { useEffect, useMemo, useRef, useState } from 'react';
import { useServices } from '@/app/context';
import { Notice } from '@/ui/components/Notice';
import { Tabs } from '@/ui/components/Tabs';
import type { TabDef } from '@/ui/components/Tabs';
import { NO_FILTER } from './catalog';
import type { Catalog, ProblemFilter } from './catalog';
import { GenerateForm, PasteForm } from './CreateForms';
import type { FormState } from './CreateForms';
import type { CreatedProblem, CreateDeps } from './createProblem';
import { ProblemList } from './ProblemList';
import type { OwnProblems } from './useOwnProblems';
import { useProblemCreator } from './useProblemCreator';
import type { CreatorKind } from './useProblemCreator';

type TabKey = 'bank' | 'paste' | 'generate';

interface ProblemSectionProps {
  /** Public rows only: everything the picker draws comes from these, never from a full problem. */
  catalog: Pick<Catalog, 'own' | 'bank'>;
  own: OwnProblems;
  selectedId: string | null;
  onSelect(id: string | null): void;
  online: boolean;
}

interface Added {
  title: string;
  /** Some tests were dropped. Only the fact is shown: test counts are part of the hidden notes. */
  droppedSome: boolean;
  saveError: string | null;
}

function addedText(added: Added): string {
  const checked = added.droppedSome
    ? 'Its tests were checked on this device, and the ones that did not hold up were dropped.'
    : 'Its tests were checked on this device.';
  if (added.saveError) {
    return `“${added.title}” is ready and chosen, but it could not be saved in this browser (${added.saveError}), so it will be gone when you close this tab. ${checked}`;
  }
  return `“${added.title}” is saved under Your problems and chosen. ${checked}`;
}

export function ProblemSection({ catalog, own, selectedId, onSelect, online }: ProblemSectionProps) {
  const services = useServices();
  const [tab, setTab] = useState<TabKey>('bank');
  const [filter, setFilter] = useState<ProblemFilter>(NO_FILTER);
  // Kept here, not in the list: a new problem resets the filters but not this preference. It is
  // not stored, so every visit starts with topics hidden.
  const [showTopics, setShowTopics] = useState(false);
  const [added, setAdded] = useState<Added | null>(null);
  // Remounting the paste form is how its textarea is cleared after a success.
  const [pasteKey, setPasteKey] = useState(0);
  const addedRef = useRef<HTMLDivElement>(null);

  const rows = useRef(catalog);
  rows.current = catalog;
  const deps = useMemo<CreateDeps>(() => ({
    ai: services.ai,
    runner: services.runner,
    archive: services.archive,
    online: () => services.online(),
    takenIds: () => new Set([...rows.current.own, ...rows.current.bank].map((row) => row.id)),
  }), [services]);

  const onCreated = (kind: CreatorKind, created: CreatedProblem) => {
    own.add(created.problem, created.saveError === null);
    onSelect(created.problem.id);
    setFilter(NO_FILTER);
    setTab('bank');
    setAdded({ title: created.problem.title, droppedSome: created.dropped > 0, saveError: created.saveError });
    if (kind === 'paste') setPasteKey((key) => key + 1);
  };
  const creator = useProblemCreator(deps, onCreated);

  // The form that had focus is hidden after a success; move focus to the message that says what happened.
  useEffect(() => {
    if (added) addedRef.current?.focus();
  }, [added]);

  const formState = (kind: CreatorKind): FormState => ({
    stage: creator.job?.kind === kind ? creator.job.stage : null,
    blocked: creator.job !== null && creator.job.kind !== kind,
    online,
    error: creator.failure?.kind === kind ? creator.failure.message : null,
    onCancel: creator.cancel,
  });

  const tabs: TabDef<TabKey>[] = [
    {
      key: 'bank',
      label: 'Problem bank',
      content: (
        <>
          {added && (
            <div ref={addedRef} tabIndex={-1} className="problem-added">
              <Notice tone={added.saveError ? 'warn' : 'ok'} live>{addedText(added)}</Notice>
            </div>
          )}
          <ProblemList
            catalog={catalog}
            selectedId={selectedId}
            onSelect={onSelect}
            own={own}
            filter={filter}
            onFilterChange={setFilter}
            showTopics={showTopics}
            onShowTopicsChange={setShowTopics}
          />
        </>
      ),
    },
    {
      key: 'paste',
      label: 'Paste your own',
      content: (
        <PasteForm
          key={pasteKey}
          state={formState('paste')}
          onSubmit={(pasted) => { setAdded(null); creator.start('paste', { pasted }); }}
        />
      ),
    },
    {
      key: 'generate',
      label: 'Generate a new one',
      content: (
        <GenerateForm
          state={formState('generate')}
          onSubmit={(topic, difficulty) => { setAdded(null); creator.start('generate', { topic, difficulty }); }}
        />
      ),
    },
  ];

  return <Tabs label="Where the problem comes from" tabs={tabs} active={tab} onChange={(key) => setTab(key)} />;
}
