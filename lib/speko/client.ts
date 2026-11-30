// Single server-side Speko SDK instance. Never import from client components.
import { Speko } from "@spekoai/sdk";
import { apiBase, requireEnv } from "../env";

let instance: Speko | undefined;

export function speko(): Speko {
  instance ??= new Speko({ apiKey: requireEnv("SPEKO_API_KEY"), baseUrl: apiBase() });
  return instance;
}
