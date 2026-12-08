import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const webpush = require("web-push");

// Chaves VAPID do Web Push (par pública/privada). A privada fica só no servidor.
export const VAPID_PUBLIC_KEY =
  "BMhqLyS3QEpRNKWqZz9HdZk0gx-m8UO4Vc6MD5mpgLpDPQm1vCEKnN5WaUUZqlRbTyhiSaNt2Ms2Iib7hRrZ1Bs";
const VAPID_PRIVATE_KEY = "mH7ltZMBXIn3QGDngdlD1vrZ403VyDqW0AxPfSTUb9I";
const VAPID_SUBJECT = "mailto:contato@sistemadiamante.shop";

let configured = false;

export function getWebPush() {
  if (!configured) {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    configured = true;
  }
  return webpush;
}
