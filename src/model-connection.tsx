import { useId, useState } from 'react';
import type { ConnectionStatus } from '../shared/models';
import { api } from './api';
import './model-connection.css';

const providerNames = { openai: 'OpenAI', openrouter: 'OpenRouter' };

function expires(value?: string) {
  if (!value) return '';
  const time = new Date(value);
  return Number.isNaN(time.valueOf()) ? '' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(time);
}

export function ModelConnection({ connection, pendingRequest, onChange }: {
  connection?: ConnectionStatus;
  pendingRequest: boolean;
  onChange(connection: ConnectionStatus): Promise<void> | void;
}) {
  const id = useId();
  const [provider, setProvider] = useState<'openai' | 'openrouter'>(connection?.provider ?? 'openai');
  const [model, setModel] = useState(connection?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const connected = Boolean(connection?.connected);
  const available = Boolean(connection?.available);
  const expiration = expires(connection?.expiresAt);

  return <div className="model-connection">
    <p className="model-intro">Connect your own model account to generate and revise primers. Samples and saved comments work without a connection.</p>
    <div className="model-local"><strong>Keep your API key on your computer</strong><p>Run Teacher locally to keep your key off the hosted demo. Your chosen model provider still receives your requests.</p><a href="https://github.com/Physsionist/zero-to-one-teacher#run-locally" target="_blank" rel="noreferrer">Clone the repository and run locally ↗</a></div>
    {connected && <div className="model-current" role="status"><span className="status-dot" /><div><strong>{connection?.provider ? providerNames[connection.provider] : 'Model'} connected</strong><span>{connection?.model}</span>{expiration && <small>Connection expires {expiration}.</small>}</div></div>}
    {!available && <p className="model-unavailable" role="status">Model connections are temporarily unavailable. You can still explore samples and save comments.</p>}
    {available && <form onSubmit={async event => {
      event.preventDefault();
      if (busy || !apiKey.trim() || !model.trim()) return;
      setBusy(true); setError(''); setMessage('');
      try {
        const request = api<ConnectionStatus>('/api/model-connection', { method: 'PUT', body: JSON.stringify({ provider, model: model.trim(), apiKey: apiKey.trim() }) });
        setApiKey('');
        const next = await request;
        await onChange(next);
        setMessage('Your model connection is saved.');
      } catch { setError('Could not connect. Check the provider, model ID, and API key, then try again.'); }
      finally { setApiKey(''); setBusy(false); }
    }}>
      <div className="model-fields">
        <div><label htmlFor={`${id}-provider`}>Provider</label><select id={`${id}-provider`} value={provider} disabled={busy} onChange={event => { setProvider(event.target.value as typeof provider); setModel(''); }}><option value="openai">OpenAI</option><option value="openrouter">OpenRouter</option></select></div>
        <div><label htmlFor={`${id}-model`}>Model ID</label><input id={`${id}-model`} value={model} onChange={event => setModel(event.target.value)} placeholder={provider === 'openai' ? 'For example: gpt-4.1-mini' : 'For example: openai/gpt-4.1-mini'} autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={160} required disabled={busy} aria-describedby={`${id}-model-note`} /></div>
      </div>
      <p className="model-field-note" id={`${id}-model-note`}>Use a model available to your account. The model must support tool calls and structured responses.</p>
      <label htmlFor={`${id}-key`}>{connected ? 'New API key' : 'API key'}</label>
      <input id={`${id}-key`} type="password" value={apiKey} onChange={event => setApiKey(event.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} minLength={10} maxLength={512} required disabled={busy} aria-describedby={`${id}-key-note`} />
      <div className="model-disclosure" id={`${id}-key-note`}><p>Connecting makes one short model call to check tool support. Your provider bills your account for this check.</p><p>Your provider also bills model calls for request screening, research, and writing. Each primer uses several calls.</p><p>Teacher sends your key to its server and saves it encrypted. The connection expires after 24 hours.</p><p>Disconnect ends the model connection and deletes the key from the active database. Closing this tab does not disconnect it.</p><p>The server operator can decrypt your key during use. Database backups can retain encrypted copies after deletion.</p><p>This app does not save your key in browser storage. Your learning request and primer content go to your provider.</p></div>
      <details className="model-storage"><summary>Encryption and deletion details</summary><p>The hosted app stores encrypted keys in Cloudflare D1. AES-256-GCM uses a fresh random 96-bit nonce for each connection.</p><p>The encryption secret lives separately in a Worker secret. Authentication binds each key to its connection, owner, provider, model, and expiry.</p><p>The server rejects expired connections immediately. Hourly cleanup deletes expired database entries in batches.</p><p>Cloudflare database history can retain encrypted records for seven or thirty days, depending on the plan.</p><a href="https://github.com/Physsionist/zero-to-one-teacher/blob/main/docs/deployment.md#credential-privacy" target="_blank" rel="noreferrer">Read credential handling and local storage details ↗</a></details>
      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p className="form-success" role="status">{message}</p>}
      <button className="primary-button model-submit" type="submit" disabled={busy || !apiKey.trim() || !model.trim()}>{busy ? 'Connecting…' : pendingRequest ? 'Connect and continue' : connected ? 'Update connection' : 'Connect my model'}</button>
    </form>}
    {connected && <div className="model-disconnect"><p>Disconnect ends this model connection and deletes its key from the active database. Your primers and preferences stay available. A provider request already sent may still incur charges.</p><button className="text-button" type="button" disabled={busy} onClick={async () => {
      setBusy(true); setApiKey(''); setError(''); setMessage('');
      try { const next = await api<ConnectionStatus>('/api/model-connection', { method: 'DELETE' }); await onChange(next); setMessage('Your model is disconnected.'); }
      catch { setError('Could not disconnect. Please try again.'); }
      finally { setBusy(false); }
    }}>Disconnect model</button></div>}
    <p className="model-limits">The connected model uses Teacher’s available tools. Image generation is not connected.</p>
  </div>;
}
