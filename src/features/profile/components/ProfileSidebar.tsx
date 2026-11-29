import { useState } from "react";
import {
  Camera,
  Calendar,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MapPin,
  Sparkles,
  User as UserIcon,
} from "lucide-react";
import type { ProfileConfigV2, ProfileShowcaseData } from "../../../lib/bindings";
import { api } from "../../../lib/api";
import { isSafeExternalLinkUrl, resolveProfileAssetUrl } from "../sanitizer";
import { ProfileAchievements } from "./ProfileAchievements";

import { Choices, ImageField, Popover } from "./ProfileEditorControls";

export interface ProfileSidebarProps {
  profile: ProfileConfigV2;
  showcase: ProfileShowcaseData;
  onlyWidget?: "avatar" | "identity" | "status" | "achievements" | "links";
  edit?: (p: ProfileConfigV2) => void;
  headerOverride?: string;
}

import { computeInitials } from "../navigationAvatar";

export function ProfileSidebar({
  profile,
  showcase,
  edit,
  onlyWidget,
  headerOverride,
}: ProfileSidebarProps) {
  const [linksExpandedMobile, setLinksExpandedMobile] = useState(false);

  const identity = profile.identity || {};
  const displayName = identity.displayName?.trim() || showcase.username || "Leitor Mangaba";
  const rawHandle = identity.handle?.trim() || showcase.username || "mangaba";
  const handle = rawHandle.startsWith("@") ? rawHandle : `@${rawHandle}`;
  const statusText = identity.status?.trim() || "Lendo no Mangaba";
  const locationText = identity.location?.trim() || null;
  const joinedAtText = identity.joinedAt?.trim() || showcase.joinedAt || "2026";
  const genderText = identity.gender?.trim() || null;
  const birthdayText = identity.birthday?.trim() || null;

  const avatarSrc = resolveProfileAssetUrl(profile.avatar?.src);
  const initials = computeInitials(displayName, handle);
  const avatarShapeClass = profile.avatar?.shape === "rounded" ? "rounded-2xl" : "rounded-full";

  const sidebarItems = profile.sidebar || ["status", "achievements", "links"];
  const validLinks = (profile.links || []).filter((l) => isSafeExternalLinkUrl(l.url));

  const renderAvatarElement = () => (
    <div className="pe-avatar">
      <div
        data-testid="profile-avatar"
        data-has-image={avatarSrc ? "true" : "false"}
        className={`relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden border-2 text-xl font-extrabold text-white shadow-md ${avatarShapeClass}`}
        style={{
          backgroundColor: profile.theme.accent,
          borderColor: "var(--profile-border)",
        }}
      >
        {avatarSrc ? (
          <img
            alt={`Avatar de ${displayName}`}
            className="h-full w-full object-cover"
            src={avatarSrc}
          />
        ) : (
          <span data-testid="profile-avatar-initials">{initials}</span>
        )}
      </div>
      {edit && (
        <Popover label="Alterar avatar" className="pe-camera" trigger={<Camera size={17} />}>
          <ImageField
            value={profile.avatar.src}
            change={(src) => edit({ ...profile, avatar: { ...profile.avatar, src } })}
          />
          <Choices
            label="Formato"
            value={profile.avatar.shape || "circle"}
            options={{ circle: "Circular", rounded: "Arredondado" }}
            change={(shape) => edit({ ...profile, avatar: { ...profile.avatar, shape } })}
          />
        </Popover>
      )}
    </div>
  );

  const renderIdentityCard = () => (
    <section
      aria-label={headerOverride || "Identidade do perfil"}
      data-testid="profile-identity-card"
      className="profile-card profile-glass-card glass profile-sidebar-identity-card p-4"
    >
      {headerOverride && (
        <div className="profile-boxed-header miel-section-header mb-3 w-full">
          <span>{headerOverride}</span>
        </div>
      )}
      {onlyWidget !== "identity" && renderAvatarElement()}
      <div className="mt-2 min-w-0 flex-1">
        {edit ? (
          <div className="pe-fields pe-controls">
            {(
              [
                ["displayName", "Nome", displayName],
                ["handle", "@handle", handle],
                ["status", "Status", statusText],
                ["location", "Localização", "Sua localização"],
              ] as const
            ).map(([key, label, hint]) => (
              <label key={key}>
                {label}
                <input
                  data-testid={"edit-identity-" + (key === "displayName" ? "name" : key)}
                  maxLength={160}
                  value={identity[key] || ""}
                  placeholder={hint}
                  onChange={(e) =>
                    edit({ ...profile, identity: { ...identity, [key]: e.target.value } })
                  }
                />
              </label>
            ))}
          </div>
        ) : (
          <>
            <h1
              data-testid="profile-display-name"
              className="truncate text-lg font-extrabold leading-tight"
            >
              {displayName}
            </h1>
            <p
              data-testid="profile-handle"
              className="truncate text-xs font-semibold profile-text-muted"
            >
              {handle}
            </p>

            {(sidebarItems.includes("status") ||
              onlyWidget === "status" ||
              onlyWidget === "identity") && (
              <div
                data-testid="profile-status-pill"
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium"
                style={{ borderColor: "var(--profile-border)" }}
              >
                <Sparkles
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: "var(--profile-accent)" }}
                />
                <span className="truncate">{statusText}</span>
              </div>
            )}
          </>
        )}
        <dl className="mt-3 space-y-1 text-xs profile-text-muted">
          {!edit && locationText && (
            <div data-testid="profile-meta-location" className="flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <dd className="truncate">{locationText}</dd>
            </div>
          )}
          <div data-testid="profile-meta-joined" className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            <dd className="truncate">Desde {joinedAtText}</dd>
          </div>
          {genderText && (
            <div data-testid="profile-meta-gender" className="flex items-center gap-1.5">
              <UserIcon className="h-3.5 w-3.5 shrink-0" />
              <dd className="truncate">{genderText}</dd>
            </div>
          )}
          {birthdayText && (
            <div data-testid="profile-meta-birthday" className="flex items-center gap-1.5">
              <span className="font-semibold">Aniversário:</span>
              <dd className="truncate">{birthdayText}</dd>
            </div>
          )}
        </dl>
      </div>
    </section>
  );

  const renderLinksCard = () => {
    if (validLinks.length === 0 && !onlyWidget) return null;
    return (
      <section
        aria-label="Links externos"
        data-testid="profile-links-card"
        className="profile-card profile-glass-card glass p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider">Links</h3>
          <button
            type="button"
            data-testid="profile-links-toggle"
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold md:hidden"
            onClick={() => setLinksExpandedMobile((v) => !v)}
            aria-expanded={linksExpandedMobile}
          >
            <span>{linksExpandedMobile ? "Ocultar" : `Ver (${validLinks.length})`}</span>
            {linksExpandedMobile ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <ul className={`mt-2 space-y-1.5 ${linksExpandedMobile ? "block" : "hidden md:block"}`}>
          {validLinks.map((lnk, idx) => (
            <li key={`${lnk.url}-${idx}`}>
              <a
                href={lnk.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid={`profile-external-link-${idx}`}
                className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs font-semibold hover:underline"
                style={{ borderColor: "var(--profile-border)" }}
                onClick={(e) => {
                  e.preventDefault();
                  void api.openExternalUrl(lnk.url).catch(() => {});
                }}
              >
                <span className="truncate">{lnk.label}</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-70" />
              </a>
            </li>
          ))}
        </ul>
      </section>
    );
  };

  if (onlyWidget === "avatar") {
    return (
      <div className="profile-card profile-glass-card glass flex items-center justify-center p-4">
        {renderAvatarElement()}
      </div>
    );
  }
  if (onlyWidget === "identity" || onlyWidget === "status") {
    return renderIdentityCard();
  }
  if (onlyWidget === "achievements") {
    return (
      <ProfileAchievements
        achievements={showcase.achievements}
        headerTitle={headerOverride || "Conquistas"}
      />
    );
  }
  if (onlyWidget === "links") {
    return renderLinksCard();
  }

  return (
    <aside
      aria-label="Barra lateral do perfil"
      data-testid="profile-sidebar"
      className="profile-sidebar-container"
    >
      {renderIdentityCard()}
      {sidebarItems.includes("achievements") && (
        <ProfileAchievements achievements={showcase.achievements} />
      )}
      {sidebarItems.includes("links") && renderLinksCard()}
    </aside>
  );
}
