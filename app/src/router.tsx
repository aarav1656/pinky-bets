import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";

export type Route = { name: "board" } | { name: "market"; pubkey: string } | { name: "proof"; pubkey: string } | { name: "stats" } | { name: "new" } | { name: "missing" };

export function parse(path: string): Route {
  const p = path.replace(/\/+$/, "") || "/";
  if (p === "/") return { name: "board" };
  if (p === "/stats") return { name: "stats" };
  if (p === "/new") return { name: "new" };
  let m = p.match(/^\/m\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  if (m) return { name: "market", pubkey: m[1] };
  m = p.match(/^\/proof\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  if (m) return { name: "proof", pubkey: m[1] };
  return { name: "missing" };
}

export function go(path: string, replace = false) {
  if (replace) history.replaceState(null, "", path); else history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo(0, 0);
}
export function useRoute(): Route {
  const [r, setR] = useState<Route>(() => parse(location.pathname));
  useEffect(() => {
    const f = () => setR(parse(location.pathname));
    window.addEventListener("popstate", f);
    return () => window.removeEventListener("popstate", f);
  }, []);
  return r;
}
export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={to}
      {...rest}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        go(to);
      }}
    />
  );
}
