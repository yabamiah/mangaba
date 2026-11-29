import { Button, Input } from "@pequiplan/ui";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";

export function MangaDexAccountForm({ onDisconnect }: { onDisconnect: () => void }) {
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    void api.getMangaDexAccountStatus().then((status) => {
      setConfigured(status.configured);
      if (status.connected) setMessage(`Conta configurada: ${status.username}`);
    }).catch(() => {});
  }, []);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (key: string) => String(fields.get(key) ?? "");
    setBusy(true);
    setMessage("");
    try {
      await api.saveMangaDexCredentials({
        clientId: value("clientId"), clientSecret: value("clientSecret"),
        username: value("username"), password: value("password"),
      });
      setConfigured(true);
      const account = await api.testMangaDexConnection();
      setMessage(`Conectado como ${account.username}`);
      form.reset();
    } catch (error) {
      setMessage(`Falha ao conectar: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api.disconnectMangaDex();
      setConfigured(false);
      setMessage("Credenciais MangaDex removidas deste dispositivo.");
      onDisconnect();
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  return <details>
    <summary>Conectar com cliente pessoal do MangaDex</summary>
    <form onSubmit={connect}>
      <fieldset disabled={busy} className="grid gap-3 py-3">
        <label>Client ID<Input name="clientId" required /></label>
        <label>Client Secret<Input name="clientSecret" type="password" required /></label>
        <label>Usuário MangaDex<Input name="username" autoComplete="username" required /></label>
        <label>Senha MangaDex<Input name="password" type="password" autoComplete="current-password" required /></label>
        <Button type="submit">{busy ? "Conectando…" : "Salvar e verificar conta"}</Button>
      </fieldset>
    </form>
    {configured && <Button type="button" variant="outline" disabled={busy} onClick={disconnect}>Remover conta e token salvo</Button>}
    <p role="status">{message}</p>
  </details>;
}
