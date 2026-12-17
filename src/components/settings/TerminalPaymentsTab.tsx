import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LoadError } from "@/components/LoadError";
import { useTranslation } from "react-i18next";
import { useUser } from "@/contexts/UserContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { terminalErrorKey, terminalRequest, type TerminalDevice, type TerminalSettings } from "@/lib/terminal-payments";

interface Props {
  clinicId: number;
  direction: "rtl" | "ltr";
}

export function TerminalPaymentsTab({ clinicId, direction }: Props) {
  const { t } = useTranslation();
  const { currentUser } = useUser();
  const path = `/settings/${clinicId}`;
  const status = useQuery({ queryKey: ["terminal-settings", currentUser?.id, clinicId], queryFn: () => terminalRequest<TerminalSettings>(path) });
  if (status.isLoading) return <p role="status">{t("loading")}</p>;
  if (status.isError) return <LoadError message={t(terminalErrorKey(status.error))} onRetry={() => void status.refetch()} />;
  if (!status.data?.available) return <p className="text-sm text-muted-foreground">{t("terminal.unavailable")}</p>;
  return <SetupForm key={clinicId} path={path} status={status.data} refresh={() => void status.refetch()} direction={direction} />;
}

function SetupForm({ path, status, refresh, direction }: { path: string; status: TerminalSettings; refresh: () => void; direction: Props["direction"] }) {
  const { t } = useTranslation();
  const [connection, setConnection] = useState(status.payplus_id ? String(status.payplus_id) : "new");
  const [payKey, setPayKey] = useState("");
  const [paySecret, setPaySecret] = useState("");
  const [device, setDevice] = useState(status.device_uid ?? "");
  const [devices, setDevices] = useState<TerminalDevice[]>([]);
  const [discovered, setDiscovered] = useState(false);
  const [organization, setOrganization] = useState("");
  const [sumitKey, setSumitKey] = useState("");
  const [deposit, setDeposit] = useState(String(status.deposit_document ?? 2));
  const [finalDocument, setFinalDocument] = useState(String(status.final_document ?? 2));
  const [description, setDescription] = useState(status.invoice_description ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try { await action(); }
    catch (cause) { setError(terminalErrorKey(cause)); }
    finally { setBusy(false); }
  }

  const payFields = connection === "new"
    ? { api_key: payKey, secret_key: paySecret }
    : { connection_id: Number(connection) };

  function discover() {
    void perform(async () => {
      const result = await terminalRequest<{ devices: TerminalDevice[] }>(`${path}/payplus`, "PUT", payFields);
      setDevices(result.devices);
      setDiscovered(true);
      if (result.devices.length === 1) setDevice(result.devices[0].uid);
    });
  }

  function savePayPlus() {
    void perform(async () => {
      const value = await terminalRequest<TerminalSettings>(`${path}/payplus`, "PUT", { ...payFields, device_uid: device.trim() });
      setConnection(String(value.payplus_id));
      setPayKey("");
      setPaySecret("");
      setMessage("terminal.saved");
      refresh();
    });
  }

  function saveSumit() {
    void perform(async () => {
      await terminalRequest(`${path}/sumit`, "PUT", { organization_id: Number(organization), private_key: sumitKey });
      setSumitKey("");
      setMessage("terminal.saved");
      refresh();
    });
  }

  function savePolicy(enabled: boolean) {
    void perform(async () => {
      await terminalRequest(`${path}/policy`, "PUT", {
        enabled, deposit_document: Number(deposit), final_document: Number(finalDocument), invoice_description: description,
      });
      setMessage("terminal.saved");
      refresh();
    });
  }

  function disconnect(provider: "payplus" | "sumit") {
    void perform(async () => {
      await terminalRequest(`${path}/${provider}`, "DELETE");
      if (provider === "payplus") {
        setDevice("");
        setDevices([]);
        setDiscovered(false);
        setConnection("new");
      }
      setMessage("terminal.saved");
      refresh();
    });
  }

  const hasPayFields = connection !== "new" || Boolean(payKey.trim() && paySecret.trim());
  const invoice = deposit === "1" || finalDocument === "1";

  return <div className="space-y-4" dir={direction}>
    {!status.live && <p className="text-sm text-muted-foreground">{t("terminal.testMode")}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{t(error, { defaultValue: t("terminal.errors.terminal_provider_unavailable") })}</p>}
    {message && <p role="status" className="text-sm">{t(message)}</p>}
    <Card>
      <CardHeader><CardTitle>PayPlus</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {status.device_label && <p className="text-sm">{t("terminal.connectedReader", { name: status.device_label })}</p>}
        <p className="text-sm text-muted-foreground">{t("terminal.payplusHelp")}{" "}
          <a href="https://docs.payplus.co.il/reference/devices-1" className="underline" target="_blank" rel="noreferrer">{t("terminal.setupGuide")}</a>
        </p>
        {(status.connections?.length ?? 0) > 0 && <Select dir={direction} value={connection} onValueChange={value => {
          setConnection(value);
          setDevices([]);
          setDiscovered(false);
        }}>
          <SelectTrigger aria-label={t("terminal.merchantConnection")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="new">{t("terminal.enterKeys")}</SelectItem>
            {status.connections?.map(account => <SelectItem key={account.id} value={String(account.id)}>{account.label}</SelectItem>)}
          </SelectContent>
        </Select>}
        {connection === "new" && <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="terminal-payplus-key">{t("terminal.apiKey")}</Label><Input id="terminal-payplus-key" type="password" autoComplete="off" dir="ltr" value={payKey} onChange={event => setPayKey(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="terminal-payplus-secret">{t("terminal.secretKey")}</Label><Input id="terminal-payplus-secret" type="password" autoComplete="off" dir="ltr" value={paySecret} onChange={event => setPaySecret(event.target.value)} /></div>
        </div>}
        {devices.length > 0 && <Select dir={direction} value={device} onValueChange={setDevice}>
          <SelectTrigger aria-label={t("terminal.reader")}><SelectValue placeholder={t("terminal.reader")} /></SelectTrigger>
          <SelectContent>{devices.map(reader => <SelectItem key={reader.uid} value={reader.uid}>{reader.label}</SelectItem>)}</SelectContent>
        </Select>}
        {discovered && devices.length === 0 && <p role="status" className="text-sm text-muted-foreground">{t("terminal.noReaders")}</p>}
        <div className="space-y-1"><Label htmlFor="terminal-device-uid">{t("terminal.readerId")}</Label><Input id="terminal-device-uid" dir="ltr" value={device} onChange={event => setDevice(event.target.value)} /></div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy || !hasPayFields} onClick={discover}>{t("terminal.findReaders")}</Button>
          <Button type="button" disabled={busy || !hasPayFields || !device.trim()} onClick={savePayPlus}>{t("terminal.connectReader")}</Button>
          {status.payplus_id && <Button type="button" variant="ghost" disabled={busy} onClick={() => disconnect("payplus")}>{t("terminal.disconnect")}</Button>}
        </div>
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>SUMIT</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {status.sumit_label && <p className="text-sm">{t("terminal.connectedBusiness", { name: status.sumit_label })}</p>}
        <p className="text-sm text-muted-foreground">{t("terminal.sumitHelp")}{" "}
          <a href="https://app.sumit.co.il/developers/keys/" className="underline" target="_blank" rel="noreferrer">{t("terminal.openSumitKeys")}</a>
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="terminal-sumit-org">{t("terminal.organizationId")}</Label><Input id="terminal-sumit-org" inputMode="numeric" dir="ltr" value={organization} onChange={event => setOrganization(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="terminal-sumit-key">{t("terminal.privateKey")}</Label><Input id="terminal-sumit-key" type="password" autoComplete="off" dir="ltr" value={sumitKey} onChange={event => setSumitKey(event.target.value)} /></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy || !/^\d+$/.test(organization.trim()) || !sumitKey.trim()} onClick={saveSumit}>{t("terminal.connectSumit")}</Button>
          {status.sumit_label && <Button type="button" variant="ghost" disabled={busy} onClick={() => disconnect("sumit")}>{t("terminal.disconnect")}</Button>}
        </div>
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>{t("terminal.documentRules")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            [deposit, setDeposit, "deposit"],
            [finalDocument, setFinalDocument, "final"],
          ] as const).map(([value, change, name]) =>
            <div key={String(name)} className="space-y-1">
              <Label htmlFor={`terminal-${name}-rule`}>{t(`terminal.${name}`)}</Label>
              <Select dir={direction} value={value} onValueChange={change}>
                <SelectTrigger id={`terminal-${name}-rule`}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="2">{t("terminal.receipt")}</SelectItem><SelectItem value="1">{t("terminal.invoiceReceipt")}</SelectItem></SelectContent>
              </Select>
            </div>
          )}
        </div>
        {invoice && <div className="space-y-1">
          <Label htmlFor="terminal-description">{t("terminal.invoiceDescription")}</Label>
          <Input id="terminal-description" maxLength={100} value={description} onChange={event => setDescription(event.target.value)} />
        </div>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy || !status.device_uid || !status.sumit_label || (invoice && !description.trim())} onClick={() => savePolicy(true)}>
            {t(status.enabled ? "terminal.saveRules" : "terminal.enable")}
          </Button>
          {status.enabled && <Button type="button" variant="outline" disabled={busy} onClick={() => savePolicy(false)}>{t("terminal.pause")}</Button>}
        </div>
      </CardContent>
    </Card>
  </div>;
}
