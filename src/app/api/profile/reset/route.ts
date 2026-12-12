import { handleResetProfile } from "@/lib/api/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(): Promise<Response> {
  return handleResetProfile();
}
