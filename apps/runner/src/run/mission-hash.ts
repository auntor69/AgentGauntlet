import { createHash } from "node:crypto";

import type { MissionManifest } from "@agent-gauntlet/contracts";

import { canonicalJson } from "../recorder/canonical.ts";

export const ASSERTION_REGISTRY_VERSION = "gauntlet.assertions.v1";
export const MODIFIER_REGISTRY_VERSION = "gauntlet.modifier.v1";

export function hashMission(mission: MissionManifest): string {
  const digest = createHash("sha256")
    .update(
      canonicalJson({
        mission,
        assertionRegistryVersion: ASSERTION_REGISTRY_VERSION,
        modifierRegistryVersion: MODIFIER_REGISTRY_VERSION,
      }),
      "utf8",
    )
    .digest("hex");
  return `sha256:${digest}`;
}
