"use client";

import { useEffect } from "react";
import { websitePreference } from "./website-preference";

export function RememberWebsite({
  userId,
  workspaceId,
  projectId,
}: {
  userId: string;
  workspaceId: string;
  projectId: string;
}) {
  useEffect(() => {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    const age = 365 * 24 * 60 * 60;
    const preference = websitePreference(userId);
    document.cookie = `${preference}=${workspaceId}.${projectId}; Path=/; SameSite=Lax; Max-Age=${age}${secure}`;
  }, [userId, workspaceId, projectId]);
  return null;
}
