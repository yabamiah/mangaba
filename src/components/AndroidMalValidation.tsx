import { useEffect, useState } from 'react';
import { Button } from '@pequiplan/ui';
import { api } from '../lib/api';

// Included in the account-validation build only.
export function AndroidMalValidation() {
  const [clientId, setClientId] = useState('');
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    void api
      .getMalAuthStatus()
      .then((status) => {
        setConnected(status.connected);
        setClientId(status.client_id ?? '');
      })
      .catch((error) => setMessage(String(error)));
  }, []);
  async function toggle() {
    setBusy(true);
    setMessage('');
    try {
      if (connected) await api.disconnectMal();
      else await api.connectMal(clientId.trim());
      const status = await api.getMalAuthStatus();
      setConnected(status.connected);
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mt-8">
      <summary>Configurações do MyAnimeList</summary>
      <div className="grid gap-3 py-3">
        {connected ? (
          <p>Conta conectada</p>
        ) : (
          <label>
            Client ID{' '}
            <input value={clientId} onChange={(event) => setClientId(event.target.value)} />
          </label>
        )}
        <Button onClick={toggle} disabled={busy || (!connected && !clientId.trim())}>
          {busy ? 'Aguardando autorização…' : connected ? 'Desconectar' : 'Conectar MyAnimeList'}
        </Button>
        {message && <p role="alert">{message}</p>}
      </div>
    </details>
  );
}
