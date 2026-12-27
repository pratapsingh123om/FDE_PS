import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { CustomerChat } from "./CustomerChat";
import { DemoDesk } from "./demo";
import "./styles.css";

const route = location.pathname.replace(/\/$/, "");
const demo = route === "" && import.meta.env.PROD ? new DemoDesk() : undefined;
async function render() {
  await demo?.init();
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>{route === "/chat" ? <CustomerChat /> : <App demo={demo} />}</React.StrictMode>,
  );
}
void render();
