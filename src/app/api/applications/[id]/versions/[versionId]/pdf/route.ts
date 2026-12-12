import { handleExportVersionPdf } from "@/lib/api/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; versionId: string }> },
): Promise<Response> {
  const { id, versionId } = await context.params;
  return handleExportVersionPdf(id, versionId, request);
}
