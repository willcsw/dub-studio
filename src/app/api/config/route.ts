import { json } from "@/lib/api";
import { appConfig } from "@/lib/app-config";

/** Public (no session): the iOS app checks this before sign-in. */
export async function GET() {
  return json(appConfig());
}
