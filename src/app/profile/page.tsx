import type { Metadata } from "next";
import { ProfileManagerClient } from "@/components/ProfileManagerClient";

export const metadata: Metadata = {
  title: "Master Profile · Application Copilot",
};

export default function ProfilePage() {
  return <ProfileManagerClient />;
}
