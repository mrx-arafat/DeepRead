import "@fontsource-variable/literata";
import "@fontsource-variable/literata/wght-italic.css";
import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource-variable/noto-sans-bengali";
import "./script-fonts.css";
import "./styles.css";
import "./library/display-font.css";
import "./library/dashboard.css";
import "./library/book-title.css";
import "./library/upload-panel.css";

import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { CrashScreen } from "./CrashScreen.tsx";
import { UpdateNotice } from "./offline/UpdateNotice.tsx";
import { keepPageStill } from "./overscroll.ts";
import { SessionProvider } from "./profiles/session.tsx";

keepPageStill();

// No StrictMode: its double-invoked effects would start, abort and restart every AI request in dev.
createRoot(document.getElementById("root")!).render(
  <CrashScreen>
    <SessionProvider>
      <App />
    </SessionProvider>
    <UpdateNotice />
  </CrashScreen>,
);
