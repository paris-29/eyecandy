import type { VRM } from '@pixiv/three-vrm';

/** Licence-relevant VRM meta, normalised across VRM 0.x and 1.0, for the settings window. */
export interface ModelInfo {
  source: string;
  /** Set when the character's own model is missing and a stand-in is shown. */
  standIn?: string;
  vrmVersion: '0.x' | '1.0';
  name: string;
  authors: string;
  /** Licence name (VRM 0.x) or licence URL (VRM 1.0). */
  license: string | null;
  commercialUse: string | null;
  redistribution: string | null;
  avatarPermission: string | null;
  otherTerms: string | null;
}

export function modelInfo(vrm: VRM, source: string): ModelInfo {
  const m = vrm.meta;
  if (m.metaVersion === '0') {
    return {
      source,
      vrmVersion: '0.x',
      name: m.title ?? 'Untitled',
      authors: m.author ?? 'Unknown',
      license: m.licenseName === 'Other' ? (m.otherLicenseUrl ?? 'Other') : (m.licenseName ?? null),
      commercialUse: m.commercialUssageName ?? null,
      redistribution: m.licenseName === 'Redistribution_Prohibited' ? 'not allowed' : null,
      avatarPermission: m.allowedUserName ?? null,
      otherTerms: m.otherPermissionUrl ?? null,
    };
  }
  return {
    source,
    vrmVersion: '1.0',
    name: m.name ?? 'Untitled',
    authors: (m.authors ?? []).join(', ') || 'Unknown',
    license: m.licenseUrl ?? null,
    commercialUse: m.commercialUsage ?? null,
    redistribution:
      m.allowRedistribution === undefined ? null : m.allowRedistribution ? 'allowed' : 'not allowed',
    avatarPermission: m.avatarPermission ?? null,
    otherTerms: m.otherLicenseUrl ?? null,
  };
}
