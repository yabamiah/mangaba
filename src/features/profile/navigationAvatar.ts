import type { ProfileConfigV2 } from "../../lib/bindings";
import { resolveProfileAssetUrl } from "./sanitizer";

export function computeInitials(displayName?: string | null, handle?: string | null): string {
  const source = (displayName || handle || "Mangaba").replace(/^@/, "").trim();
  if (!source) return "MG";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] || ""}${parts[1]![0] || ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function navigationAvatar(profile: ProfileConfigV2, username?: string | null) {
  return {
    enabled: Boolean(profile.avatar.useInAppHeader),
    initials: computeInitials(profile.identity?.displayName || username, profile.identity?.handle),
    src: resolveProfileAssetUrl(profile.avatar.src),
    accent: profile.theme.accent,
  };
}

export function notifyNavigationAvatar(profile: ProfileConfigV2, username?: string | null) {
  window.dispatchEvent(
    new CustomEvent("mangaba:profile-updated", { detail: navigationAvatar(profile, username) })
  );
}
