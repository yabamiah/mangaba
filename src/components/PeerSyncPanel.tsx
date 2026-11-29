import { invoke } from '@tauri-apps/api/core';
import { Button, Input, Progress, Select } from '@pequiplan/ui';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { isAndroid } from '../app/android';
import type { FollowedManga } from '../lib/bindings';

type Peer = { id: string; name: string; address: string };
type Status = {
  phase: string;
  message: string;
  invite: string;
  code: string;
  desktop: string;
  mobile: string;
  done: number;
  total: number;
  published: number;
};
const size = (bytes: number) =>
  (bytes / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB';

export function PeerSyncPanel({ books, reload }: { books: FollowedManga[]; reload: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [peers, setPeers] = useState<Peer[]>([]);
  const [peer, setPeer] = useState('');
  const [ips, setIps] = useState<string[]>([]);
  const [ip, setIp] = useState('');
  const [address, setAddress] = useState('');
  const [invitation, setInvitation] = useState('');
  const [qr, setQr] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const completed = useRef('');
  const refresh = useRef(reload);
  refresh.current = reload;
  const busy = !!status?.phase && !['done', 'error'].includes(status.phase);
  const local = books.filter((b) => b.manga.id.startsWith('local-'));
  async function devices() {
    setPeers(await invoke<Peer[]>('peer_list'));
  }
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await invoke<Status>('peer_status');
        if (!active) return;
        setStatus(next);
        const key = next.published + '-' + next.phase;
        if (completed.current !== key) {
          completed.current = key;
          if (isAndroid && (next.published || next.phase === 'done')) refresh.current();
          await devices();
        }
      } catch (e) {
        if (active) setError(String(e));
      }
      if (active) timer = setTimeout(poll, 750);
    }
    void poll();
    if (!isAndroid)
      void invoke<string[]>('peer_addresses')
        .then((values) => {
          if (active) {
            setIps(values);
            setIp((prev) => (values.includes(prev) ? prev : (values[0] ?? '')));
          }
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    let active = true;
    setQr('');
    if (status?.invite)
      void QRCode.toDataURL(status.invite, { width: 260, margin: 4 })
        .then((img) => {
          if (active) setQr(img);
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    return () => {
      active = false;
    };
  }, [status?.invite]);
  async function act(fn: () => Promise<unknown>) {
    setError('');
    setPending(true);
    try {
      await fn();
      setStatus(await invoke<Status>('peer_status'));
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  function receive(text: string) {
    return invoke('peer_receive', { invite: text, peer: peer || null, address: address || null });
  }
  const [scanning, setScanning] = useState(false);
  useEffect(() => {
    if (!scanning) return;
    document.documentElement.classList.add('qr-camera');
    return () => {
      document.documentElement.classList.remove('qr-camera');
    };
  }, [scanning]);
  const stopCamera = useRef<(() => void) | null>(null);
  useEffect(() => () => stopCamera.current?.(), []);
  async function scan() {
    const scanner = await import('@tauri-apps/plugin-barcode-scanner');
    if ((await scanner.checkPermissions()) !== 'granted' && (await scanner.requestPermissions()) !== 'granted')
      throw Error('Câmera indisponível. Cole o convite do computador abaixo.');
    let cancelled = false;
    let expired = false;
    const stop = () => { cancelled = true; void scanner.cancel().catch(() => {}); };
    stopCamera.current = stop;
    setScanning(true);
    const timer = window.setTimeout(() => { expired = true; stop(); }, 45000);
    let content: string;
    try {
      const result = await scanner.scan({ windowed: true, cameraDirection: 'back', formats: [scanner.Format.QRCode] });
      content = result.content;
    } catch (e) {
      if (expired) throw Error('O QR code não foi lido. Tente novamente ou cole o convite manual.');
      if (cancelled) return;
      throw e;
    } finally {
      window.clearTimeout(timer);
      stopCamera.current = null;
      setScanning(false);
    }
    await receive(content);
  }
  const decide = (choice: string) => void act(() => invoke('peer_decide', { choice }));
  return (
    <div className="grid w-full max-w-xl gap-4 text-sm text-foreground">
      {scanning && createPortal(<div className="qr-viewfinder" role="dialog" aria-modal="true" aria-label="Escanear convite">
        <p>Enquadre o QR code do computador</p>
        <div className="qr-frame" aria-hidden="true" />
        <Button onClick={() => stopCamera.current?.()}>Cancelar leitura</Button>
      </div>, document.body)}
          {!busy && (
            <>
              <label>
                Dispositivo
                <Select options={[{ value: '', label: 'Novo pareamento' }, ...peers.map(p => ({ value: p.id, label: p.name }))]}
                  value={peer}
                  onChange={(e) => {
                    setPeer(e.target.value);
                    setAddress(peers.find((p) => p.id === e.target.value)?.address ?? '');
                  }}
                />
              </label>
              {peer && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    void act(async () => {
                      await invoke('peer_forget', { id: peer });
                      setPeer('');
                      await devices();
                    })
                  }
                >
                  Remover pareamento
                </Button>
              )}
              {!isAndroid ? (
                <>
                  <label>
                    Endereço desta rede
                    <Select options={ips.map(a => ({ value: a, label: a }))} value={ip} onChange={(e) => setIp(e.target.value)} />
                  </label>
                  {!ips.length && <p>Nenhum endereço de rede local disponível.</p>}
                  <fieldset className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-border-light p-3">
                    <legend className="px-1 font-medium">Obras locais para enviar</legend>
                    {local.length === 0 && (
                      <p>Importe uma obra na Biblioteca para enviar ao celular.</p>
                    )}
                    {local.map(({ manga }) => (
                      <label className="flex items-center gap-2 py-1" key={manga.id}>
                        <input
                          type="checkbox"
                          checked={ids.includes(manga.id)}
                          onChange={(e) =>
                            setIds((prev) =>
                              e.target.checked
                                ? [...prev, manga.id]
                                : prev.filter((id) => id !== manga.id)
                            )
                          }
                        />
                        {manga.title}
                      </label>
                    ))}
                  </fieldset>
                  <Button
                    disabled={pending || !ids.length || !ip}
                    onClick={() =>
                      void act(() => invoke('peer_host', { ids, ip, peer: peer || null }))
                    }
                  >
                    Abrir sessão
                  </Button>
                </>
              ) : peer ? (
                <>
                  <label>
                    Endereço do computador
                    <Input value={address} onChange={(e) => setAddress(e.target.value)} />
                  </label>
                  <Button disabled={pending} onClick={() => void act(() => receive(''))}>
                    Sincronizar
                  </Button>
                </>
              ) : (
                <>
                  <Button disabled={pending} onClick={() => void act(scan)}>
                    Escanear QR code
                  </Button>
                  <label>
                    Convite manual
                    <Input
                      autoCapitalize="none"
                      autoComplete="off"
                      spellCheck={false}
                      value={invitation}
                      onChange={(e) => setInvitation(e.target.value)}
                      placeholder="Cole o convite do computador"
                    />
                  </label>
                  <Button
                    variant="outline"
                    disabled={pending || !invitation.trim()}
                    onClick={() => void act(() => receive(invitation))}
                  >
                    Usar convite
                  </Button>
                </>
              )}
            </>
          )}
          {status?.message && (
            <p role={status.phase === 'error' ? 'alert' : 'status'}>{status.message}</p>
          )}
          {status?.invite && (
            <>
              {qr && <img className="mx-auto h-auto max-w-full" src={qr} width="260" height="260" alt="QR code de pareamento" />}
              <label>
                Convite manual · válido por 5 minutos
                <Input readOnly value={status.invite} onFocus={(e) => e.target.select()} />
              </label>
            </>
          )}
          {status?.code && <strong>Código de confirmação · {status.code}</strong>}
          {!!status?.total && (
            <div>
              <Progress aria-label="Transferência das obras" max={status.total} value={status.done} />
              <p>
                {size(status.done)} de {size(status.total)} · {status.published} capítulo(s)
                disponível(is)
              </p>
            </div>
          )}
          {status?.phase === 'approve' && (
            <Button disabled={pending} onClick={() => decide('yes')}>
              Os códigos coincidem · autorizar
            </Button>
          )}
          {status?.phase === 'accept' && (
            <Button disabled={pending} onClick={() => decide('yes')}>
              Receber obras
            </Button>
          )}
          {status?.phase === 'conflict' && (
            <>
              <Button disabled={pending} onClick={() => decide('desktop')}>
                Computador · {status.desktop}
              </Button>
              <Button disabled={pending} onClick={() => decide('mobile')}>
                Celular · {status.mobile}
              </Button>
            </>
          )}
          {busy && (
            <Button variant="outline" disabled={pending} onClick={() => decide('cancel')}>
              Encerrar sessão
            </Button>
          )}
          {error && <p className="text-destructive" role="alert">{error}</p>}
    </div>
  );
}
