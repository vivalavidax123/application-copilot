import { handleCreateApplication, handleListApplications } from "@/lib/api/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListApplications(request);
}

export function POST(request: Request): Promise<Response> {
  return handleCreateApplication(request);
}
