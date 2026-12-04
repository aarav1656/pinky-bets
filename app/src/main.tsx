import "./polyfill";
import "@fontsource/young-serif/400.css";
import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/600.css";
import "@fontsource/courier-prime/400.css";
import "@fontsource/courier-prime/700.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { loadConfig } from "./config";
import { tg } from "./tg";
import { WalletHub } from "./wallet";
import { App } from "./App";

tg.boot();
loadConfig().finally(() => {
  createRoot(document.getElementById("root")!).render(
    <WalletHub>
      <App />
    </WalletHub>,
  );
});
