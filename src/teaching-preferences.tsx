import React, { useState } from 'react';
import type { Profile, TeachingSkill } from '../shared/schema';
import type { TeachingCapabilities } from '../shared/capabilities';
import { api } from './api';

const strategyLabels: Record<TeachingSkill['strategy'], string> = {
  worked_example: 'Start with a worked example', define_notation: 'Introduce notation explicitly',
  step_by_step: 'Explain intermediate steps', compare_cases: 'Compare concrete cases',
  process_diagram: 'Show the process visually', retrieval_practice: 'Include an application question',
  concise: 'Keep the core explanation concise', deeper_reasoning: 'Explain the reasoning in more depth',
};

export function TeachingPreferences({ profile, onSave }: { profile: Profile; onSave(profile: Profile): void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const skills = profile.teachingSkills ?? [];
  const remove = async (id: string) => {
    setBusy(id); setError('');
    try {
      const result = await api<{ profile: Profile }>(`/api/profile/skills/${encodeURIComponent(id)}`, { method: 'DELETE' });
      onSave(result.profile);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(null); }
  };
  return <section className="teaching-skills" aria-labelledby="teaching-skills-title">
    <h3 id="teaching-skills-title">How the teacher adapts</h3>
    <p>The teacher infers tentative teaching preferences from comments you choose to remember. These guide its agents’ skills.</p>
    <p>Feedback does not prove mastery or establish a fixed learning style. Removing a preference affects future primers.</p>
    {skills.length ? <ul>{skills.map(skill => <li key={skill.id}>
      <strong>{strategyLabels[skill.strategy]}</strong>
      <small>{skill.scope === 'general' ? 'Across topics' : `For ${skill.topic}`} · Inferred from your comments</small>
      <p>{skill.rationale}</p>
      <button type="button" className="text-button" disabled={busy !== null} onClick={() => void remove(skill.id)}>{busy === skill.id ? 'Removing…' : 'Remove teaching preference'}</button>
    </li>)}</ul> : <p>No teaching preferences inferred yet. Add passage comments and select Update primer to begin.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}

export function CapabilityDetails({ capabilities }: { capabilities?: TeachingCapabilities }) {
  if (!capabilities) return null;
  return <details className="teaching-capabilities no-print">
    <summary>What this teacher can do</summary>
    <ul>
      <li>Explain ideas with equations, process diagrams, and comparison tables.</li>
      <li>Search scholarly sources during live generation. Source access can be limited.</li>
      <li>Adapt teaching preferences from remembered comments after a successful revision.</li>
      <li>Image generation is not connected to this teacher. It can use process diagrams or tables instead.</li>
      <li>A model API key does not automatically provide tools from a chat application.</li>
      <li>The model API must support the tools and structured results this teacher uses.</li>
    </ul>
    {!capabilities.liveGeneration && <p>Live generation is unavailable on this instance. Samples and saved comments remain available.</p>}
  </details>;
}
