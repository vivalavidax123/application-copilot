import { handleGetProfile, handlePutProfile } from "@/lib/api/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Promise<Response> {
  return handleGetProfile();
}

export function PUT(request: Request): Promise<Response> {
  return handlePutProfile(request);
}
