import type { Metadata } from "next";
import { ApplicationWorkbenchClient } from "@/components/ApplicationWorkbenchClient";

export const metadata: Metadata = {
  title: "Workbench · Application Copilot",
};

export default async function ApplicationWorkbenchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ApplicationWorkbenchClient applicationId={id} />;
}
