import assert from "node:assert/strict";
import test from "node:test";
import { groupSquadPlayers } from "../src/football.ts";

const player = (id, position, positionCode) => ({
  id,
  name: id,
  position,
  positionCode,
  jersey: "",
});

test("groups squad players in goalkeeper, defender, midfielder, forward order", () => {
  const grouped = groupSquadPlayers([
    player("Forward", "Forward", "F"),
    player("Midfielder", "Midfielder", "M"),
    player("Goalkeeper", "Goalkeeper", "G"),
    player("Defender", "Defender", "D"),
  ]);

  assert.deepEqual(grouped.map((group) => group.position), [
    "Goalkeeper",
    "Defender",
    "Midfielder",
    "Forward",
  ]);
});

test("uses ESPN position abbreviations and puts unrecognized positions last", () => {
  const grouped = groupSquadPlayers([
    player("Unknown", "Utility", ""),
    player("Keeper", "Keeper", "G"),
    player("Back", "Fullback", ""),
  ]);

  assert.deepEqual(grouped.map((group) => group.position), ["Goalkeeper", "Defender", "Other"]);
});
