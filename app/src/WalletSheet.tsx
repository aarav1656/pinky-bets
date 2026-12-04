import { useEffect, useState } from "react";
import { useHub, askGas } from "./wallet";
import { money, short, acctUrl } from "./chain";
import { tg } from "./tg";
import { Chip } from "./ui";

export function WalletChip({ onOpen }: { onOpen(): void }) {
  const h = useHub();
  const pk = h.publicKey?.toBase58();
  return (
    <button type="button" className="walletchip" onClick={onOpen} aria-label="Open wallet">
      <span className="wc-tag">{h.mode === "burner" ? "Burner" : h.adapter.connectedName ?? "Wallet"}</span>
      <span className="wc-bal mono">
        {h.status === "funding" ? "funding…" : h.balances ? money(h.balances.usdc) : h.status === "error" ? "rpc busy" : pk ? "…" : "no wallet"}
        <small> mUSDC</small>
      </span>
    </button>
  );
}

/** Shown when a wallet cannot pay fees: mUSDC alone does not move a transaction. */
export function SolHelp() {
  const h = useHub();
  const [copied, setCopied] = useState(false);
  const [gasMsg, setGasMsg] = useState<string | null>(null);
  const pk = h.publicKey?.toBase58();
  if (!pk || !h.balances || h.balances.sol >= 0.004) return null;
  return (
    <div className="solhelp" role="status">
      <b>This wallet needs a little devnet SOL for network fees.</b>
      <p>Devnet SOL pays the network fees. Tap Get gas to ask for a drip, or send a few thousandths of devnet SOL to your address.</p>
      {gasMsg && <p className="note note-bad" role="status">{gasMsg}. Send a few thousandths of devnet SOL to your address, then Refresh.</p>}
      <div className="sheet-actions">
        <button type="button" className="btn btn-sec" onClick={async () => { try { await navigator.clipboard.writeText(pk); setCopied(true); } catch { /* clipboard blocked */ } }}>{copied ? "Address copied" : "Copy my address"}</button>
        <button type="button" className="btn btn-sec" onClick={async () => { if (h.publicKey) setGasMsg(await askGas(h.publicKey)); await h.refresh(); }}>Get gas</button>
        <button type="button" className="btn btn-ghost" onClick={() => h.refresh()}>Refresh</button>
      </div>
    </div>
  );
}

export function WalletSheet({ onClose }: { onClose(): void }) {
  const h = useHub();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [imp, setImp] = useState("");
  const [showImp, setShowImp] = useState(false);
  const pk = h.publicKey?.toBase58() ?? null;
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);

  const claim = async () => {
    setBusy(true); setMsg(null);
    const r = await h.faucet();
    setMsg(r.ok ? "Faucet paid out. Balances refreshed." : r.reason);
    setBusy(false);
  };
  const copy = async (text: string | null, what: string) => {
    if (!text) return;
    try { await navigator.clipboard.writeText(text); setMsg(what + " copied."); } catch { setMsg("Copy blocked by this browser."); }
  };
  const detected = h.adapter.wallets.filter((w) => w.readyState === "Installed" || w.readyState === "Loadable");

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="Wallet" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>Your wallet</h2>
          <Chip tone="warn">devnet, play money</Chip>
          <button type="button" className="btn btn-ghost btn-x" onClick={onClose} aria-label="Close">Close</button>
        </header>

        <div className="seg" role="tablist">
          <button type="button" role="tab" aria-selected={h.mode === "burner"} className={h.mode === "burner" ? "on" : ""} onClick={() => h.setMode("burner")}>Burner<small>zero install</small></button>
          <button type="button" role="tab" aria-selected={h.mode === "adapter"} className={h.mode === "adapter" ? "on" : ""} onClick={() => h.setMode("adapter")}>Phantom / Solflare<small>your own</small></button>
        </div>

        {h.mode === "adapter" && !h.adapter.connectedName && (
          <div className="walletlist">
            {detected.length === 0 && <p className="note">No Phantom or Solflare is installed in this browser. Switch to the burner, it signs without a popup.</p>}
            {detected.map((w) => (
              <button type="button" key={w.adapter.name} className="btn btn-sec walletbtn" onClick={() => h.adapter.pick(w.adapter.name)} disabled={h.adapter.connecting}>
                <img src={w.adapter.icon} alt="" width="20" height="20" /> {h.adapter.connecting ? "Connecting…" : "Connect " + w.adapter.name}
              </button>
            ))}
          </div>
        )}

        {pk && (
          <dl className="ledger">
            <div><dt>Address</dt><dd className="mono"><a href={acctUrl(pk)} target="_blank" rel="noopener">{short(pk, 6)}</a> <button type="button" className="linkbtn" onClick={() => copy(pk, "Address")}>copy</button></dd></div>
            <div><dt>mUSDC</dt><dd className="mono">{h.balances ? money(h.balances.usdc) : "…"}</dd></div>
            <div><dt>SOL for fees</dt><dd className="mono">{h.balances ? h.balances.sol.toFixed(4) : "…"}</dd></div>
            {tg.inside && <div><dt>Telegram</dt><dd>{h.linked ? "linked to this wallet" : "linking…"}</dd></div>}
          </dl>
        )}

        <SolHelp />
        {h.error && <p className="note note-bad">{h.error}</p>}
        <div className="sheet-actions">
          <button type="button" className="btn btn-red" onClick={claim} disabled={busy || !pk}>{busy ? "Asking the faucet…" : "Get 1,000 mUSDC"}</button>
          <button type="button" className="btn btn-sec" onClick={() => h.refresh()} disabled={!pk}>Refresh balances</button>
        </div>

        {h.mode === "burner" && (
          <div className="burnertools">
            <p className="note">This burner lives {tg.inside ? "in your Telegram cloud storage" : "in this browser"}. It only ever holds devnet play money.</p>
            <div className="sheet-actions">
              <button type="button" className="btn btn-sec" onClick={() => copy(h.burner.exportKey(), "Private key")}>Copy key to move it</button>
              <button type="button" className="btn btn-ghost" onClick={() => setShowImp((s) => !s)}>Import a key</button>
              <button type="button" className="btn btn-ghost" onClick={async () => { if (confirm("Replace this burner with a brand new one? Save the key first if it holds anything you want.")) await h.burner.reset(); }}>New burner</button>
            </div>
            {showImp && (
              <form className="importrow" onSubmit={async (e) => { e.preventDefault(); try { await h.burner.importKey(imp); setImp(""); setShowImp(false); setMsg("Imported."); } catch { setMsg("That is not a base58 secret key."); } }}>
                <input value={imp} onChange={(e) => setImp(e.target.value)} placeholder="base58 secret key" className="input mono" autoComplete="off" spellCheck={false} />
                <button type="submit" className="btn btn-sec">Use it</button>
              </form>
            )}
          </div>
        )}
        {h.mode === "adapter" && h.adapter.connectedName && (
          <div className="sheet-actions"><button type="button" className="btn btn-ghost" onClick={() => h.adapter.disconnect()}>Disconnect {h.adapter.connectedName}</button></div>
        )}
        {msg && <p className="note" role="status">{msg}</p>}
      </div>
    </div>
  );
}
