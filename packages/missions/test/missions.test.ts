import assert from "node:assert/strict";
import test from "node:test";

import { missionSummarySchema } from "@agent-gauntlet/contracts";

import {
  getMission,
  listMissions,
  MissionNotFoundError,
  SHOPPER_MISSION_ID,
  shopperMission,
} from "../src/index.ts";

test("the Shopper mission is registered and validated", () => {
  assert.equal(shopperMission.id, SHOPPER_MISSION_ID);
  assert.equal(shopperMission.version, "1.0.0");
  assert.equal(shopperMission.scoring.parActions, 5);
  assert.equal(shopperMission.assertions.length, 3);
  assert.equal(getMission(SHOPPER_MISSION_ID), shopperMission);
  assert.throws(() => getMission("market.missing"), MissionNotFoundError);
});

test("mission summaries expose metadata but not hidden configuration", () => {
  const missions = listMissions();
  assert.equal(missions.length, 1);

  const summary = missions[0];
  assert.ok(summary !== undefined);
  assert.equal(summary.id, SHOPPER_MISSION_ID);
  assert.equal(summary.parActions, 5);
  assert.equal(summary.chaosMode, "none");
  assert.equal(missionSummarySchema.safeParse(summary).success, true);
  assert.equal(Object.hasOwn(summary, "assertions"), false);
  assert.equal(Object.hasOwn(summary, "fulfillment"), false);
  assert.equal(Object.hasOwn(summary, "initialState"), false);
});
