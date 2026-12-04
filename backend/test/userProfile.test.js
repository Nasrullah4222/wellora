import assert from "node:assert/strict";
import test from "node:test";
import { profileSchema } from "../src/controllers/userController.js";

test("profile updates may omit optional patient health details", () => {
  const result = profileSchema.safeParse({ fullName: "Taylor Patient" });
  assert.equal(result.success, true);
});

test("patient health profile accepts nullable measurements and trims text fields", () => {
  const result = profileSchema.safeParse({
    fullName: "Taylor Patient",
    licenseNumber: "",
    healthProfile: {
      heightCm: null,
      weightKg: 68.25,
      dietaryPreferences: "  Vegetarian  ",
      activityLevel: "  Moderate  ",
      medicalConditions: "",
      fitnessGoals: "  Improve mobility  ",
    },
  });

  assert.equal(result.success, true);
  assert.equal(result.data.licenseNumber, undefined);
  assert.equal(result.data.healthProfile.heightCm, null);
  assert.equal(result.data.healthProfile.dietaryPreferences, "Vegetarian");
  assert.equal(result.data.healthProfile.activityLevel, "Moderate");
  assert.equal(result.data.healthProfile.fitnessGoals, "Improve mobility");
});

test("patient health profile rejects measurements outside numeric column range", () => {
  const result = profileSchema.safeParse({
    fullName: "Taylor Patient",
    healthProfile: {
      heightCm: 1000,
      weightKg: 68.25,
      dietaryPreferences: "",
      activityLevel: "Moderate",
      medicalConditions: "",
      fitnessGoals: "",
    },
  });

  assert.equal(result.success, false);
});
