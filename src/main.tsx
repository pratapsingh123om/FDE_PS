import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { CustomerChat } from "./CustomerChat";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{location.pathname === "/chat" ? <CustomerChat /> : <App />}</React.StrictMode>,
);
